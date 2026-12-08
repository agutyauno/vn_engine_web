import {
  PUBLISHED_BUNDLE_FORMAT_VERSION,
  type AssetCategory,
  type AssetRef,
  type Instruction,
  type ProjectTitleSettings,
  type PublishedGameBundle,
} from '@vn-engine/shared-types';
import { validateAssetId } from '@vn-engine/dsl-compiler';
import { sanitizeProjectDisplay, sanitizeProjectGameplay } from './projectSettings';

export type GameBundleError = 'not_object' | 'unsupported_version' | 'invalid_field';

export type GameBundleParseResult =
  | { ok: true; bundle: PublishedGameBundle; warnings: string[] }
  | { ok: false; error: GameBundleError };

/**
 * Kiểm tra giá trị có phải là Record (object thông thường, không null, không mảng).
 */
function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

/**
 * Kiểm tra giá trị có phải là chuỗi không rỗng.
 */
function isNonEmptyString(val: unknown): val is string {
  return typeof val === 'string' && val.length > 0;
}

/**
 * Trả về chuỗi đã cắt khoảng trắng hai đầu nếu còn ký tự khác khoảng trắng, ngược lại trả undefined.
 */
function readTrimmedNonEmptyString(val: unknown): string | undefined {
  if (typeof val !== 'string') {
    return undefined;
  }
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Tập hợp các category asset hợp lệ theo hợp đồng AssetRef. */
const VALID_ASSET_CATEGORIES: ReadonlySet<string> = new Set<AssetCategory>([
  'background',
  'sprite',
  'bgm',
  'sfx',
  'voice',
  'ui',
]);

function isAssetCategory(val: unknown): val is AssetCategory {
  return typeof val === 'string' && VALID_ASSET_CATEGORIES.has(val);
}

/**
 * Phân loại và phân giải storageUrl an toàn theo nguyên tắc Zero-Trust:
 * - Từ chối ngay nếu chứa ký tự điều khiển (< 0x20 hoặc 0x7F).
 * - Từ chối các tiền tố nguy hiểm: //, \, /\, \/.
 * - Cho phép data:image/, data:audio/, http:, https:.
 * - URL tương đối:
 *   + Khi có baseUrl: resolve qua new URL(url, baseUrl), chỉ chấp nhận khi resolved.origin === baseUrl.origin và protocol http:/https:.
 *   + Khi không có baseUrl: giữ nguyên nếu không có tiền tố nguy hiểm và không chứa ký tự điều khiển.
 * - Mọi scheme khác hoặc URL lỗi -> loại bỏ asset và ghi nhận warning kèm asset id.
 */
function resolveSafeStorageUrl(
  rawUrl: unknown,
  assetId: string,
  baseUrl: string | undefined,
  warnings: string[],
): string | null {
  if (typeof rawUrl !== 'string') {
    warnings.push(`Asset '${assetId}' excluded: storageUrl is not a string.`);
    return null;
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    warnings.push(`Asset '${assetId}' excluded: storageUrl is empty.`);
    return null;
  }

  // 1. Từ chối ngay nếu chứa ký tự điều khiển ở bất kỳ vị trí nào
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      warnings.push(`Asset '${assetId}' excluded: storageUrl contains control characters.`);
      return null;
    }
  }

  // 2. Từ chối các URL bắt đầu bằng //, \, /\ (ngăn chặn protocol-relative và backslash authority bypass)
  if (trimmed.startsWith('//') || trimmed.startsWith('\\') || trimmed.startsWith('/\\')) {
    warnings.push(
      `Asset '${assetId}' excluded: disallowed prefix '//', '\\', or '/\\' in storageUrl '${trimmed}'.`,
    );
    return null;
  }

  const lower = trimmed.toLowerCase();

  // 3. Chấp nhận data URL hợp lệ cho hình ảnh và âm thanh
  if (lower.startsWith('data:image/') || lower.startsWith('data:audio/')) {
    return trimmed;
  }

  // 4. Chấp nhận URL tuyệt đối http:// và https://
  if (lower.startsWith('http://') || lower.startsWith('https://')) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return trimmed;
      }
      warnings.push(
        `Asset '${assetId}' excluded: disallowed protocol '${parsed.protocol}' in storageUrl '${trimmed}'.`,
      );
      return null;
    } catch {
      warnings.push(`Asset '${assetId}' excluded: invalid absolute URL '${trimmed}'.`);
      return null;
    }
  }

  // 5. Kiểm tra scheme khác (RFC 3986)
  const schemeMatch = lower.match(/^[a-z][a-z0-9+.-]*:/);
  if (schemeMatch) {
    warnings.push(
      `Asset '${assetId}' excluded: disallowed URL scheme '${schemeMatch[0]}' in storageUrl '${trimmed}'.`,
    );
    return null;
  }

  // 6. URL tương đối (không có scheme, không bắt đầu bằng //, \, /\)
  if (baseUrl !== undefined && baseUrl.trim().length > 0) {
    try {
      const baseParsed = new URL(baseUrl);
      const resolved = new URL(trimmed, baseParsed);
      if (
        resolved.origin === baseParsed.origin &&
        (resolved.protocol === 'http:' || resolved.protocol === 'https:')
      ) {
        return resolved.href;
      }
      warnings.push(
        `Asset '${assetId}' excluded: resolved URL origin '${resolved.origin}' or protocol '${resolved.protocol}' mismatch with baseUrl '${baseUrl}'.`,
      );
      return null;
    } catch {
      warnings.push(
        `Asset '${assetId}' excluded: unable to resolve relative URL '${trimmed}' against baseUrl '${baseUrl}'.`,
      );
      return null;
    }
  }

  return trimmed;
}

/**
 * Phân tích và kiểm tra tính hợp lệ của PublishedGameBundle từ dữ liệu thô (Zero-Trust).
 * Dựng object mới chỉ từ các key đã biết để ngăn chặn prototype pollution.
 */
export function parseGameBundle(raw: unknown, baseUrl?: string): GameBundleParseResult {
  // 1. Kiểm tra đối tượng
  if (!isRecord(raw)) {
    return { ok: false, error: 'not_object' };
  }

  // 2. Kiểm tra phiên bản định dạng
  if (raw.formatVersion !== PUBLISHED_BUNDLE_FORMAT_VERSION) {
    return { ok: false, error: 'unsupported_version' };
  }

  // 3. Kiểm tra các trường bắt buộc cơ bản (projectId, title)
  const projectId = raw.projectId;
  if (!isNonEmptyString(projectId)) {
    return { ok: false, error: 'invalid_field' };
  }

  const title = raw.title;
  if (!isNonEmptyString(title)) {
    return { ok: false, error: 'invalid_field' };
  }

  // 4. Kiểm tra program (mảng các instruction có type chuỗi)
  const rawProgram = raw.program;
  if (!Array.isArray(rawProgram)) {
    return { ok: false, error: 'invalid_field' };
  }

  for (const item of rawProgram) {
    if (!isRecord(item) || !isNonEmptyString(item.type)) {
      return { ok: false, error: 'invalid_field' };
    }
  }
  // Giữ nguyên object gốc của program
  const program = rawProgram as Instruction[];

  // 5. Kiểm tra assets (mảng các asset có id hợp lệ, category thuộc 6 loại và ext không rỗng)
  const rawAssets = raw.assets;
  if (!Array.isArray(rawAssets)) {
    return { ok: false, error: 'invalid_field' };
  }

  const warnings: string[] = [];
  const assets: AssetRef[] = [];

  for (const item of rawAssets) {
    if (!isRecord(item)) {
      return { ok: false, error: 'invalid_field' };
    }

    const id = item.id;
    if (!isNonEmptyString(id)) {
      return { ok: false, error: 'invalid_field' };
    }

    const category = item.category;
    if (!isAssetCategory(category)) {
      return { ok: false, error: 'invalid_field' };
    }

    const ext = item.ext;
    if (!isNonEmptyString(ext)) {
      return { ok: false, error: 'invalid_field' };
    }

    if (validateAssetId(id, category, []) !== null) {
      return { ok: false, error: 'invalid_field' };
    }

    // Phân loại an toàn storageUrl
    const safeUrl = resolveSafeStorageUrl(item.storageUrl, id, baseUrl, warnings);
    if (safeUrl === null) {
      continue;
    }

    const sizeBytes =
      typeof item.sizeBytes === 'number' && Number.isFinite(item.sizeBytes) && item.sizeBytes >= 0
        ? item.sizeBytes
        : 0;

    const safeAsset: AssetRef = {
      id,
      category,
      ext,
      storageUrl: safeUrl,
      sizeBytes,
    };

    if (typeof item.version === 'number' && Number.isFinite(item.version)) {
      safeAsset.version = item.version;
    }

    assets.push(safeAsset);
  }

  // 6. Kiểm tra publishedAt (phải là số hữu hạn)
  const publishedAt = raw.publishedAt;
  if (typeof publishedAt !== 'number' || !Number.isFinite(publishedAt)) {
    return { ok: false, error: 'invalid_field' };
  }

  // Dựng PublishedGameBundle mới chỉ từ key đã biết
  const bundle: PublishedGameBundle = {
    formatVersion: 1,
    projectId,
    title,
    program,
    assets,
    publishedAt,
  };

  // 7. Thông tin tác giả và phiên bản game (cắt khoảng trắng, bỏ khi sai kiểu hoặc chỉ khoảng trắng)
  const author = readTrimmedNonEmptyString(raw.author);
  if (author !== undefined) {
    bundle.author = author;
  }
  const gameVersion = readTrimmedNonEmptyString(raw.gameVersion);
  if (gameVersion !== undefined) {
    bundle.gameVersion = gameVersion;
  }

  // 8. titleSettings: chỉ khi là record, giữ 3 key asset string và credits (nguyên văn nếu có ký tự khác khoảng trắng)
  if (isRecord(raw.titleSettings)) {
    const rawSettings = raw.titleSettings;
    const cleaned: ProjectTitleSettings = {};
    if (typeof rawSettings.backgroundAssetId === 'string') {
      cleaned.backgroundAssetId = rawSettings.backgroundAssetId;
    }
    if (typeof rawSettings.logoAssetId === 'string') {
      cleaned.logoAssetId = rawSettings.logoAssetId;
    }
    if (typeof rawSettings.bgmAssetId === 'string') {
      cleaned.bgmAssetId = rawSettings.bgmAssetId;
    }
    if (typeof rawSettings.credits === 'string' && rawSettings.credits.trim().length > 0) {
      cleaned.credits = rawSettings.credits;
    }
    if (Object.keys(cleaned).length > 0) {
      bundle.titleSettings = cleaned;
    }
  }

  // 9. entryScene: chỉ khi là chuỗi không rỗng
  if (isNonEmptyString(raw.entryScene)) {
    bundle.entryScene = raw.entryScene;
  }

  // 10. displaySettings/gameplaySettings (TASK-APPLY-SETTINGS AC-10): chuẩn hoá theo §4;
  // không phải record thì bỏ field, bundle vẫn hợp lệ.
  const displaySettings = sanitizeProjectDisplay(raw.displaySettings);
  if (displaySettings) {
    bundle.displaySettings = displaySettings;
  }
  const gameplaySettings = sanitizeProjectGameplay(raw.gameplaySettings);
  if (gameplaySettings) {
    bundle.gameplaySettings = gameplaySettings;
  }

  return {
    ok: true,
    bundle,
    warnings,
  };
}

export type GameBundleLoadResult =
  | {
      kind: 'bundle';
      bundle: PublishedGameBundle;
      warnings: string[];
      source: 'embedded' | 'file';
    }
  | { kind: 'none' }
  | {
      kind: 'error';
      error: GameBundleError | 'invalid_json' | 'fetch_failed';
    };

export interface LoadGameBundleOptions {
  document: Document;
  fetchFn: (url: string) => Promise<Response>;
  baseUrl: string;
}

/**
 * Nạp PublishedGameBundle theo thứ tự ưu tiên:
 * 1. Script nhúng trong HTML: <script id="vn-game-bundle" type="application/json">
 * 2. File project.json cạnh player qua fetchFn
 * 3. Không tìm thấy (404) -> kind: 'none'
 */
export async function loadGameBundle({
  document,
  fetchFn,
  baseUrl,
}: LoadGameBundleOptions): Promise<GameBundleLoadResult> {
  // 1. Kiểm tra script nhúng trong HTML
  const scriptElement = document.getElementById('vn-game-bundle');
  if (
    scriptElement &&
    scriptElement.tagName.toUpperCase() === 'SCRIPT' &&
    (scriptElement as HTMLScriptElement).type === 'application/json'
  ) {
    let raw: unknown;
    try {
      raw = JSON.parse(scriptElement.textContent ?? '');
    } catch {
      return { kind: 'error', error: 'invalid_json' };
    }

    const parseResult = parseGameBundle(raw, baseUrl);
    if (!parseResult.ok) {
      return { kind: 'error', error: parseResult.error };
    }

    return {
      kind: 'bundle',
      bundle: parseResult.bundle,
      warnings: parseResult.warnings,
      source: 'embedded',
    };
  }

  // 2. Không có script hợp lệ -> fetch file project.json cạnh player
  const projectUrl = new URL('project.json', baseUrl).href;
  let response: Response;
  try {
    response = await fetchFn(projectUrl);
  } catch {
    return { kind: 'error', error: 'fetch_failed' };
  }

  if (response.status === 404) {
    return { kind: 'none' };
  }

  if (!response.ok) {
    return { kind: 'error', error: 'fetch_failed' };
  }

  // SPA fallback (vite preview, Cloudflare Pages, Netlify): trả 200 + text/html khi không tìm thấy project.json
  const contentType = response.headers?.get ? response.headers.get('content-type') : null;
  if (contentType && contentType.toLowerCase().includes('text/html')) {
    return { kind: 'none' };
  }

  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    return { kind: 'error', error: 'invalid_json' };
  }

  const parseResult = parseGameBundle(raw, baseUrl);
  if (!parseResult.ok) {
    return { kind: 'error', error: parseResult.error };
  }

  return {
    kind: 'bundle',
    bundle: parseResult.bundle,
    warnings: parseResult.warnings,
    source: 'file',
  };
}
