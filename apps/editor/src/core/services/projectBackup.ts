/**
 * Sao lưu và khôi phục project (TASK-BACKUP). Thuần: không đụng IndexedDB hay DOM.
 *
 * File sao lưu là ZIP gồm `manifest.json`, `project.json` và `assets/<sha256>`. Khi đọc, mọi thứ
 * trong file được coi là không tin cậy: kiểm tra đường dẫn, giới hạn kích thước, hash từng file,
 * và dựng lại `Project` bằng cách chép từng khoá đã biết.
 */
import { zipSync, unzipSync, strToU8, strFromU8, type Zippable, type Unzipped } from 'fflate';
import type {
  Project,
  ScriptFile,
  AssetRef,
  AssetCategory,
  VariableDeclaration,
  UICustomScreen,
  CustomScriptScreen,
  ProjectDisplaySettings,
  ProjectGameplaySettings,
  ProjectEditorSettings,
  ProjectTitleSettings,
} from '@vn-engine/shared-types';
import { GAME_ID_PATTERN } from '../utils/gameId';
import { isCurrentAssetRef } from '../utils/assetFormat';
import { LegacyAssetFormatError } from '../contracts/repository';

export const BACKUP_FORMAT = 'taleforge-backup';
export const BACKUP_FORMAT_VERSION = 1;

export interface BackupLimits {
  maxArchiveBytes: number;
  maxEntries: number;
  maxFileBytes: number;
  maxTotalBytes: number;
  maxJsonBytes: number;
}

const MB = 1024 * 1024;

export const BACKUP_LIMITS: BackupLimits = {
  maxArchiveBytes: 600 * MB,
  maxEntries: 2000,
  maxFileBytes: 200 * MB,
  maxTotalBytes: 1024 * MB,
  maxJsonBytes: 20 * MB,
};

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  formatVersion: typeof BACKUP_FORMAT_VERSION;
  exportedAt: number;
  assets: Array<{
    assetId: string;
    file: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
  }>;
}

export type BackupError =
  | 'not_zip'
  | 'missing_entry'
  | 'unsupported_format'
  | 'unsafe_path'
  | 'too_large'
  | 'integrity'
  | 'invalid_project'
  | 'legacy_asset_format';

export type BackupParseResult =
  | { ok: true; project: Project; blobs: Map<string, Blob>; warnings: string[] }
  | { ok: false; error: BackupError; message: string };

const MANIFEST_PATH = 'manifest.json';
const PROJECT_PATH = 'project.json';
const ASSET_PATH = /^assets\/[0-9a-f]{64}$/;

const isRemoteUrl = (url: string): boolean => /^https?:\/\//i.test(url);
const isInlineMediaUrl = (url: string): boolean => /^data:(image|audio)\//i.test(url);

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest))
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
}

const notRestorable = (reason: string): Error =>
  new Error(`This backup could not be restored later, so it was not saved. ${reason}`);

/**
 * Tạo file sao lưu. File được đọc lại bằng chính bộ kiểm tra của phần nhập trước khi trả về, nên
 * không bao giờ giao cho người dùng một bản sao lưu mà Import sẽ từ chối (ném Error nêu lý do).
 */
export async function buildProjectBackup({
  project,
  getAssetBlob,
  now = Date.now(),
  limits = BACKUP_LIMITS,
}: {
  project: Project;
  getAssetBlob: (assetId: string) => Promise<Blob | null>;
  now?: number;
  limits?: BackupLimits;
}): Promise<{ zip: Uint8Array; warnings: string[] }> {
  const warnings: string[] = [];
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    exportedAt: now,
    assets: [],
  };
  const assets: AssetRef[] = [];
  const files: Zippable = {};

  for (const asset of project.assets || []) {
    const url = asset.storageUrl ?? '';
    if (isRemoteUrl(url)) {
      assets.push({ ...asset });
      continue;
    }

    const blob = await getAssetBlob(asset.id);
    if (blob) {
      if (blob.size > limits.maxFileBytes) {
        throw notRestorable(`The file of asset "${asset.id}" is too large for a backup.`);
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const sha256 = await sha256Hex(bytes);
      const file = `assets/${sha256}`;
      // Ảnh/âm thanh đã nén sẵn nên chỉ lưu, không nén lại
      files[file] = [bytes, { level: 0 }];
      manifest.assets.push({
        assetId: asset.id,
        file,
        mimeType: blob.type || 'application/octet-stream',
        sizeBytes: bytes.byteLength,
        sha256,
      });
      assets.push({ ...asset, storageUrl: '' });
      continue;
    }

    if (isInlineMediaUrl(url)) {
      assets.push({ ...asset });
      continue;
    }

    warnings.push(`Asset "${asset.id}" has no stored file and was not backed up.`);
    assets.push({ ...asset, storageUrl: '' });
  }

  const zip = zipSync({
    [MANIFEST_PATH]: strToU8(JSON.stringify(manifest, null, 2)),
    [PROJECT_PATH]: strToU8(JSON.stringify({ ...project, assets }, null, 2)),
    ...files,
  });

  const check = await parseProjectBackup(zip, {
    newProjectId: project.id,
    existingTitles: [],
    limits,
  });
  if (!check.ok) {
    throw notRestorable(check.message);
  }

  return { zip, warnings };
}

// ------------------------------------------------------------------------------------------------
// Đọc file sao lưu
// ------------------------------------------------------------------------------------------------

class BackupRejected extends Error {
  constructor(
    readonly code: BackupError,
    message: string,
  ) {
    super(message);
  }
}

const reject = (code: BackupError, message: string): never => {
  throw new BackupRejected(code, message);
};

const invalid = (what: string): never =>
  reject('invalid_project', `Invalid project data: ${what}.`);

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const object = (value: unknown, what: string): Json => (isObject(value) ? value : invalid(what));

const list = (value: unknown, what: string): unknown[] =>
  Array.isArray(value) ? value : invalid(what);

const text = (value: unknown, what: string): string =>
  typeof value === 'string' ? value : invalid(what);

const name = (value: unknown, what: string): string => text(value, what) || invalid(what);

const num = (value: unknown, what: string): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : invalid(what);

const bool = (value: unknown, what: string): boolean =>
  typeof value === 'boolean' ? value : invalid(what);

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], what: string): T =>
  allowed.find(item => item === value) ?? invalid(what);

/** Giá trị tuỳ chọn: chỉ kiểm tra khi có mặt, để không sinh khoá `undefined`. */
function optional<K extends string, T>(
  source: Json,
  key: K,
  read: (value: unknown, what: string) => T,
): Partial<Record<K, T>> {
  const value = source[key];
  if (value === undefined) return {};
  return { [key]: read(value, key) } as Partial<Record<K, T>>;
}

const ASSET_CATEGORIES: readonly AssetCategory[] = [
  'background',
  'sprite',
  'bgm',
  'sfx',
  'voice',
  'ui',
];
const UI_SLOTS: readonly UICustomScreen['targetSlot'][] = [
  'dialogueBox',
  'choiceMenu',
  'backlog',
  'mainMenu',
  'settingsMenu',
  'saveLoadScreen',
];

function readScript(value: unknown): ScriptFile {
  const f = object(value, 'script file');
  return {
    id: name(f.id, 'file id'),
    name: name(f.name, 'file name'),
    content: text(f.content, 'file content'),
    order: num(f.order, 'file order'),
    version: num(f.version, 'file version'),
    ...optional(f, 'updatedBy', text),
  };
}

function readAsset(value: unknown): AssetRef {
  if (!isCurrentAssetRef(value)) {
    reject('legacy_asset_format', new LegacyAssetFormatError().message);
  }
  const a = object(value, 'asset');
  const storageUrl = text(a.storageUrl, 'asset storageUrl');
  if (storageUrl !== '' && !isRemoteUrl(storageUrl) && !isInlineMediaUrl(storageUrl)) {
    invalid('asset storageUrl is not allowed');
  }
  return {
    id: name(a.id, 'asset id'),
    category: oneOf(a.category, ASSET_CATEGORIES, 'asset category'),
    ext: name(a.ext, 'asset ext'),
    storageUrl,
    sizeBytes: num(a.sizeBytes, 'asset size'),
    ...optional(a, 'version', num),
  };
}

function readVariable(value: unknown): VariableDeclaration {
  const v = object(value, 'variable');
  const type = oneOf(v.type, ['string', 'number', 'boolean'] as const, 'variable type');
  const defaultValue = v.defaultValue;
  if (
    (typeof defaultValue !== 'string' &&
      typeof defaultValue !== 'number' &&
      typeof defaultValue !== 'boolean') ||
    typeof defaultValue !== type
  ) {
    return invalid('variable default value');
  }
  return { name: name(v.name, 'variable name'), type, defaultValue };
}

function readUiScreen(value: unknown): UICustomScreen {
  const s = object(value, 'UI screen');
  return {
    id: name(s.id, 'UI screen id'),
    name: text(s.name, 'UI screen name'),
    targetSlot: oneOf(s.targetSlot, UI_SLOTS, 'UI screen slot'),
    template: text(s.template, 'UI screen template'),
    ...optional(s, 'cssContent', text),
    ...optional(s, 'version', num),
  };
}

function readScriptScreen(value: unknown): CustomScriptScreen {
  const s = object(value, 'custom script');
  return {
    id: name(s.id, 'custom script id'),
    name: text(s.name, 'custom script name'),
    scriptContent: text(s.scriptContent, 'custom script content'),
    ...optional(s, 'version', num),
  };
}

function readDisplay(value: unknown): ProjectDisplaySettings {
  const d = object(value, 'display settings');
  return {
    width: num(d.width, 'display width'),
    height: num(d.height, 'display height'),
    orientation: oneOf(d.orientation, ['landscape', 'portrait'] as const, 'orientation'),
    lockAspectRatio: bool(d.lockAspectRatio, 'aspect ratio lock'),
  };
}

function readGameplay(value: unknown): ProjectGameplaySettings {
  const g = object(value, 'gameplay settings');
  const volumes = object(g.defaultVolumes, 'default volumes');
  return {
    unmetChoiceDisplay: oneOf(
      g.unmetChoiceDisplay,
      ['hidden', 'disabled'] as const,
      'unmet choice display',
    ),
    textSpeed: num(g.textSpeed, 'text speed'),
    autoForwardDelay: num(g.autoForwardDelay, 'auto delay'),
    defaultVolumes: {
      master: num(volumes.master, 'master volume'),
      bgm: num(volumes.bgm, 'music volume'),
      sfx: num(volumes.sfx, 'sound volume'),
      voice: num(volumes.voice, 'voice volume'),
    },
  };
}

function readEditor(value: unknown): ProjectEditorSettings {
  const e = object(value, 'editor settings');
  return {
    autoSave: bool(e.autoSave, 'auto save'),
    autoSaveDebounceMs: num(e.autoSaveDebounceMs, 'auto save delay'),
    ...optional(e, 'requireExplicitSceneEndings', bool),
  };
}

function readTitle(value: unknown): ProjectTitleSettings {
  const t = object(value, 'title settings');
  return {
    ...optional(t, 'backgroundAssetId', text),
    ...optional(t, 'logoAssetId', text),
    ...optional(t, 'bgmAssetId', text),
    ...optional(t, 'credits', text),
  };
}

function assertUnique(ids: string[], what: string): void {
  if (new Set(ids).size !== ids.length) invalid(`duplicate ${what}`);
}

function readProject(
  value: unknown,
  identity: { id: string; existingTitles: readonly string[]; now: number },
): Project {
  const p = object(value, 'project');
  const files = list(p.files, 'files').map(readScript);
  const assets = list(p.assets, 'assets').map(readAsset);
  assertUnique(
    files.map(f => f.id),
    'file id',
  );
  assertUnique(
    assets.map(a => a.id),
    'asset id',
  );
  const listOrEmpty = (key: string) => (p[key] === undefined ? [] : list(p[key], key));

  return {
    id: identity.id,
    title: uniqueTitle(name(p.title, 'title'), identity.existingTitles),
    version: 1,
    ownerId: 'local-author',
    defaultLanguage:
      p.defaultLanguage === undefined ? 'en' : text(p.defaultLanguage, 'default language'),
    updatedAt: identity.now,
    ...optional(p, 'description', text),
    ...optional(p, 'author', text),
    ...optional(p, 'gameVersion', text),
    ...optional(p, 'entryScene', text),
    ...optional(p, 'displaySettings', readDisplay),
    ...optional(p, 'gameplaySettings', readGameplay),
    ...optional(p, 'editorSettings', readEditor),
    ...optional(p, 'titleSettings', readTitle),
    ...readGameId(p),
    files,
    variables: listOrEmpty('variables').map(readVariable),
    assets,
    uiScreens: listOrEmpty('uiScreens').map(readUiScreen),
    customScripts: listOrEmpty('customScripts').map(readScriptScreen),
  };
}

/**
 * Mã game của project khôi phục: lấy `gameId` trong file; bản sao lưu cũ chưa có thì suy từ `id`
 * cũ để save của người chơi vẫn khớp.
 */
function readGameId(source: Json): { gameId?: string } {
  if (source.gameId !== undefined) {
    const value = text(source.gameId, 'game id');
    return GAME_ID_PATTERN.test(value) ? { gameId: value } : invalid('game id');
  }
  const previousId = source.id;
  return typeof previousId === 'string' && GAME_ID_PATTERN.test(previousId)
    ? { gameId: previousId }
    : {};
}

function uniqueTitle(title: string, existing: readonly string[]): string {
  if (!existing.includes(title)) return title;
  let candidate = `${title} (imported)`;
  for (let n = 2; existing.includes(candidate); n++) {
    candidate = `${title} (imported ${n})`;
  }
  return candidate;
}

/** Giải nén, kiểm tra đường dẫn và kích thước khai báo TRƯỚC khi fflate cấp phát bộ nhớ. */
function extract(data: Uint8Array, limits: BackupLimits): Unzipped {
  if (data.byteLength > limits.maxArchiveBytes) {
    reject('too_large', 'The backup file is too large.');
  }
  let entries = 0;
  let total = 0;
  try {
    return unzipSync(data, {
      filter: file => {
        if (++entries > limits.maxEntries) {
          reject('too_large', 'The backup contains too many files.');
        }
        if (file.name === 'assets/') return false;
        const isJson = file.name === MANIFEST_PATH || file.name === PROJECT_PATH;
        if (!isJson && !ASSET_PATH.test(file.name)) {
          reject('unsafe_path', `The backup contains an unexpected file: "${file.name}".`);
        }
        total += file.originalSize;
        const perFile = isJson ? limits.maxJsonBytes : limits.maxFileBytes;
        if (file.originalSize > perFile || total > limits.maxTotalBytes) {
          reject('too_large', 'The backup is too large when extracted.');
        }
        return true;
      },
    });
  } catch (err) {
    if (err instanceof BackupRejected) throw err;
    return reject('not_zip', 'This file is not a valid TaleForge backup ZIP.');
  }
}

function parseJson(bytes: Uint8Array, code: BackupError, path: string): unknown {
  try {
    return JSON.parse(strFromU8(bytes));
  } catch {
    return reject(code, `${path} is not valid JSON.`);
  }
}

function readManifest(value: unknown): BackupManifest['assets'] {
  if (
    !isObject(value) ||
    value.format !== BACKUP_FORMAT ||
    value.formatVersion !== BACKUP_FORMAT_VERSION ||
    !Array.isArray(value.assets)
  ) {
    return reject(
      'unsupported_format',
      'This backup format is not supported by this version of TaleForge Studio.',
    );
  }
  return value.assets.map(item => {
    const a = object(item, 'manifest entry');
    return {
      assetId: name(a.assetId, 'manifest asset id'),
      file: text(a.file, 'manifest file'),
      mimeType: text(a.mimeType, 'manifest mime type'),
      sizeBytes: num(a.sizeBytes, 'manifest size'),
      sha256: text(a.sha256, 'manifest hash'),
    };
  });
}

export async function parseProjectBackup(
  data: Uint8Array,
  {
    newProjectId,
    existingTitles,
    now = Date.now(),
    limits = BACKUP_LIMITS,
  }: {
    newProjectId: string;
    existingTitles: readonly string[];
    now?: number;
    limits?: BackupLimits;
  },
): Promise<BackupParseResult> {
  try {
    const entries = extract(data, limits);
    const entry = (path: string): Uint8Array =>
      entries[path] ?? reject('missing_entry', `The backup is missing "${path}".`);

    const manifestAssets = readManifest(
      parseJson(entry(MANIFEST_PATH), 'unsupported_format', MANIFEST_PATH),
    );
    const project = readProject(parseJson(entry(PROJECT_PATH), 'invalid_project', PROJECT_PATH), {
      id: newProjectId,
      existingTitles,
      now,
    });

    const knownIds = new Set(project.assets.map(a => a.id));
    assertUnique(
      manifestAssets.map(a => a.assetId),
      'manifest asset id',
    );

    const blobs = new Map<string, Blob>();
    for (const item of manifestAssets) {
      if (!knownIds.has(item.assetId)) invalid(`file for unknown asset "${item.assetId}"`);
      if (!ASSET_PATH.test(item.file)) {
        reject('unsafe_path', `The manifest points to an unexpected file: "${item.file}".`);
      }
      const bytes = entry(item.file);
      if (
        bytes.byteLength !== item.sizeBytes ||
        item.file !== `assets/${item.sha256}` ||
        (await sha256Hex(bytes)) !== item.sha256
      ) {
        reject('integrity', `The file for asset "${item.assetId}" is damaged or was modified.`);
      }
      blobs.set(item.assetId, new Blob([new Uint8Array(bytes)], { type: item.mimeType }));
    }

    const warnings = project.assets
      .filter(a => a.storageUrl === '' && !blobs.has(a.id))
      .map(a => `Asset "${a.id}" has no file in this backup.`);

    return { ok: true, project, blobs, warnings };
  } catch (err) {
    if (err instanceof BackupRejected) {
      return { ok: false, error: err.code, message: err.message };
    }
    throw err;
  }
}
