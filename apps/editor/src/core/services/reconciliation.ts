import type { Project, EngineDiagnostic } from '@vn-engine/shared-types';

export type DiagnosticSeverity = 'error' | 'warning' | 'info';
export type DiagnosticCategory = 'compiler' | 'asset' | 'character' | 'runtime' | 'storage';

export interface EditorDiagnostic extends Omit<EngineDiagnostic, 'timestamp'> {
  timestamp?: number;
  fileName?: string;
  quickFix?: {
    type: 'create_asset' | 'create_character' | 'define_variable' | 'create_expression';
    targetId: string;
    prefillData?: Record<string, unknown>;
  };
}

export interface ScriptReference {
  file: string;
  line: number;
  col?: number;
  endLine?: number;
  endCol?: number;
  type?: 'background' | 'audio' | 'inspect' | 'character' | 'sprite';
}

export interface UncreatedExpressionRef {
  charId: string;
  expressionKey: string;
  file: string;
  line: number;
  col?: number;
  endLine?: number;
  endCol?: number;
}

export interface UncreatedSpriteRef {
  tag: string;
  variant?: string;
  file: string;
  line: number;
  col?: number;
  endLine?: number;
  endCol?: number;
}

export interface ReconciliationReport {
  uncreatedCharacters: string[];
  uncreatedAssets: string[];
  unusedAssets: string[];
  assetReferences: Record<string, ScriptReference[]>;
  characterReferences: Record<string, ScriptReference[]>;
  uncreatedExpressions?: UncreatedExpressionRef[];
  expressionReferences?: Record<string, ScriptReference[]>;
  uncreatedSprites?: UncreatedSpriteRef[];
  spriteReferences?: Record<string, ScriptReference[]>;
}

export interface DeletionSafetyResult {
  safe: boolean;
  references: ScriptReference[];
  error?: string;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function resolveSpriteSpan(
  rawLine: string | undefined,
  tag: string,
  variant: string | undefined,
  fallbackLine: number,
): { col: number; endLine: number; endCol: number } {
  if (!rawLine) return { col: 1, endLine: fallbackLine, endCol: 1 };
  const targetText = variant ? `${tag}.${variant}` : tag;
  const regex = new RegExp(`\\b${escapeRegExp(tag)}(?:\\.${escapeRegExp(variant || '')})?\\b`, 'i');
  const match = regex.exec(rawLine);
  if (match) {
    const col = match.index + 1;
    return { col, endLine: fallbackLine, endCol: col + match[0].length };
  }
  const idx = rawLine.indexOf(targetText);
  if (idx !== -1) {
    const col = idx + 1;
    return { col, endLine: fallbackLine, endCol: col + targetText.length };
  }
  return { col: 1, endLine: fallbackLine, endCol: 1 };
}

function resolveExpressionSpan(
  rawLine: string | undefined,
  charId: string,
  expressionKey: string,
  fallbackLine: number,
): { col: number; endLine: number; endCol: number } {
  if (!rawLine) return { col: 1, endLine: fallbackLine, endCol: 1 };
  const regex = new RegExp(`\\b${escapeRegExp(charId)}\\.(${escapeRegExp(expressionKey)})\\b`);
  const match = regex.exec(rawLine);
  if (match) {
    const col = match.index + charId.length + 1 + 1;
    return { col, endLine: fallbackLine, endCol: col + expressionKey.length };
  }
  const dotIdx = rawLine.indexOf(`.${expressionKey}`);
  if (dotIdx !== -1) {
    const col = dotIdx + 1 + 1;
    return { col, endLine: fallbackLine, endCol: col + expressionKey.length };
  }
  return { col: 1, endLine: fallbackLine, endCol: 1 };
}

/** Khóa `tag.variant` (lowercase, variant mặc định 'default') của một sprite. */
function spriteCompositeKey(tag: string, variant: string | undefined): string {
  return `${tag.trim().toLowerCase()}.${(variant || 'default').trim().toLowerCase()}`;
}

/** Khóa sprite của asset (category 'sprite' hoặc có tag); undefined nếu không phải sprite có tag. */
function spriteAssetKey(asset: {
  category?: string;
  tag?: string;
  variant?: string;
}): string | undefined {
  if (asset.category !== 'sprite' && !asset.tag) return undefined;
  const tag = (asset.tag || '').trim();
  return tag ? spriteCompositeKey(tag, asset.variant) : undefined;
}

export function scanActiveReconciliation(project: Project): ReconciliationReport {
  const assetRefMap: Record<string, ScriptReference[]> = {};
  const charRefMap: Record<string, ScriptReference[]> = {};
  const exprRefMap: Record<string, ScriptReference[]> = {};
  const spriteRefMap: Record<string, ScriptReference[]> = {};
  const uncreatedExpressions: UncreatedExpressionRef[] = [];
  const uncreatedSprites: UncreatedSpriteRef[] = [];

  const recordAssetRef = (
    assetName: string,
    file: string,
    line: number,
    type: 'background' | 'audio' | 'inspect',
  ) => {
    const cleanName = assetName.trim();
    if (!cleanName) return;
    if (!assetRefMap[cleanName]) {
      assetRefMap[cleanName] = [];
    }
    assetRefMap[cleanName]!.push({ file, line, type });
  };

  const recordCharRef = (charId: string, file: string, line: number) => {
    const cleanId = charId.trim().toLowerCase();
    if (!cleanId) return;
    if (!charRefMap[cleanId]) {
      charRefMap[cleanId] = [];
    }
    charRefMap[cleanId]!.push({ file, line, type: 'character' });
  };

  const legacyChars: Array<{ id: string; name?: string; sprites?: Record<string, string> }> =
    (
      project as unknown as {
        characters?: Array<{ id: string; name?: string; sprites?: Record<string, string> }>;
      }
    ).characters || [];
  const knownCharIds = new Set(legacyChars.map(c => (c.id || '').trim().toLowerCase()));
  const charMap = new Map<string, (typeof legacyChars)[0]>();
  for (const c of legacyChars) {
    if (c.id) charMap.set(c.id.trim().toLowerCase(), c);
  }

  const knownAssetKeys = new Set<string>();
  const knownSpriteKeys = new Set<string>();
  for (const asset of project.assets || []) {
    if (asset.id) {
      knownAssetKeys.add(asset.id.trim());
      knownAssetKeys.add(asset.id.trim().toLowerCase());
    }
    if (asset.name) {
      knownAssetKeys.add(asset.name.trim());
      knownAssetKeys.add(asset.name.trim().toLowerCase());
      const cleanName = asset.name.replace(/\.[^/.]+$/, '').trim();
      if (cleanName) {
        knownAssetKeys.add(cleanName);
        knownAssetKeys.add(cleanName.toLowerCase());
      }
    }
    if (asset.category === 'sprite' || asset.tag) {
      const aTag = (asset.tag || '').trim().toLowerCase();
      const aVariant = (asset.variant || 'default').trim().toLowerCase();
      if (aTag) {
        knownSpriteKeys.add(`${aTag}.${aVariant}`);
        if (aVariant === 'default') {
          knownSpriteKeys.add(aTag);
        }
      }
      if (asset.id) {
        knownSpriteKeys.add(asset.id.trim().toLowerCase());
      }
      if (asset.name) {
        knownSpriteKeys.add(asset.name.trim().toLowerCase());
        const clean = asset.name
          .replace(/\.[^/.]+$/, '')
          .trim()
          .toLowerCase();
        knownSpriteKeys.add(clean);
      }
    }
  }

  for (const file of project.files || []) {
    const fileName = file.name || 'unnamed.vns';
    const lines = (file.content || '').split('\n');

    for (let i = 0; i < lines.length; i++) {
      const lineNum = i + 1;
      const rawLine = lines[i]!;
      const trimmed = rawLine.trim();

      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) {
        continue;
      }

      // DSL 1.1.0: background <asset_id> (with optional args/transition)
      const bgMatch = trimmed.match(/^background\s+([a-zA-Z0-9_]+)(?:\s*\(|\s+transition:|\s*$)/i);
      if (bgMatch && bgMatch[1]) {
        recordAssetRef(bgMatch[1], fileName, lineNum, 'background');
      }

      // Legacy support: scene "bg_filename.ext" (quoted with file extension, not scene block declaration)
      const legacySceneMatch = trimmed.match(/^scene\s+["']([^"']+\.[a-zA-Z0-9]+)["']/i);
      if (legacySceneMatch && legacySceneMatch[1]) {
        recordAssetRef(legacySceneMatch[1], fileName, lineNum, 'background');
      }

      // Show sprite statement: show <tag>[.<variant>]
      const showMatch = trimmed.match(/^show\s+([a-zA-Z0-9_]+)(?:\.([a-zA-Z0-9_]+))?/i);
      if (showMatch && showMatch[1]) {
        const tag = showMatch[1];
        const variant = showMatch[2];
        const span = resolveSpriteSpan(rawLine, tag, variant, lineNum);
        const tagLower = tag.toLowerCase();
        const variantLower = (variant || 'default').toLowerCase();
        const compositeKey = `${tagLower}.${variantLower}`;

        if (!spriteRefMap[compositeKey]) {
          spriteRefMap[compositeKey] = [];
        }
        spriteRefMap[compositeKey]!.push({
          file: fileName,
          line: lineNum,
          col: span.col,
          endLine: span.endLine,
          endCol: span.endCol,
          type: 'character',
        });
        if (!spriteRefMap[tagLower]) {
          spriteRefMap[tagLower] = [];
        }
        spriteRefMap[tagLower]!.push({
          file: fileName,
          line: lineNum,
          col: span.col,
          endLine: span.endLine,
          endCol: span.endCol,
          type: 'character',
        });

        if (knownAssetKeys.has(tag) || knownAssetKeys.has(tagLower)) {
          recordAssetRef(tag, fileName, lineNum, 'background');
        }

        // Also maintain backward-compatible character & expression references
        recordCharRef(tag, fileName, lineNum);
        if (variant) {
          const exprSpan = resolveExpressionSpan(rawLine, tag, variant, lineNum);
          if (!exprRefMap[compositeKey]) {
            exprRefMap[compositeKey] = [];
          }
          exprRefMap[compositeKey]!.push({
            file: fileName,
            line: lineNum,
            col: exprSpan.col,
            endLine: exprSpan.endLine,
            endCol: exprSpan.endCol,
            type: 'character',
          });

          if (knownCharIds.has(tagLower)) {
            const charObj = charMap.get(tagLower);
            const hasSprite = Boolean(
              charObj?.sprites && Object.prototype.hasOwnProperty.call(charObj.sprites, variant),
            );
            if (!hasSprite) {
              uncreatedExpressions.push({
                charId: charObj?.id || tag,
                expressionKey: variant,
                file: fileName,
                line: lineNum,
                col: exprSpan.col,
                endLine: exprSpan.endLine,
                endCol: exprSpan.endCol,
              });
            }
          }
        }

        const matchesSprite =
          knownSpriteKeys.has(compositeKey) ||
          (variantLower === 'default' && knownSpriteKeys.has(tagLower));

        if (!matchesSprite) {
          uncreatedSprites.push({
            tag,
            variant: variant || undefined,
            file: fileName,
            line: lineNum,
            col: span.col,
            endLine: span.endLine,
            endCol: span.endCol,
          });
        }
      }

      // Hide statement: hide <target_id>
      const hideMatch = trimmed.match(/^hide\s+([a-zA-Z0-9_]+)/i);
      if (hideMatch && hideMatch[1] && hideMatch[1].toLowerCase() !== 'dialogue') {
        recordCharRef(hideMatch[1], fileName, lineNum);
      }

      // Dialogue lines (char: "..." or char as "...": "...") and reveal statements
      // represent spoken dialogue or text aliases and do NOT require visual sprites in CharacterManager.
      // Therefore, they are not recorded as character references for uncreated character warnings.

      // Audio statements: play music/sound/voice/bgs <asset_id>
      const playMatch = trimmed.match(/^play\s+(?:music|sound|voice|bgs)\s+["']?([^"'\s]+)["']?/i);
      if (playMatch && playMatch[1]) {
        recordAssetRef(playMatch[1], fileName, lineNum, 'audio');
        const introMatch = trimmed.match(/\bintro\s*:\s*["']([^"'\s]+)["']/i);
        if (introMatch && introMatch[1]) {
          recordAssetRef(introMatch[1], fileName, lineNum, 'audio');
        }
      }

      // Inspect statements
      const inspectMatch = trimmed.match(/^inspect\s+["']?([^"'\s]+)["']?/i);
      if (inspectMatch && inspectMatch[1]) {
        recordAssetRef(inspectMatch[1], fileName, lineNum, 'inspect');
      }
    }
  }

  const uncreatedCharacters: string[] = [];
  if (knownCharIds.size > 0 || (project as unknown as { characters?: unknown[] }).characters) {
    for (const charId of Object.keys(charRefMap)) {
      if (!knownCharIds.has(charId)) {
        uncreatedCharacters.push(charId);
      }
    }
  }

  const uncreatedAssets: string[] = [];
  for (const assetRef of Object.keys(assetRefMap)) {
    if (!knownAssetKeys.has(assetRef) && !knownAssetKeys.has(assetRef.toLowerCase())) {
      uncreatedAssets.push(assetRef);
    }
  }

  const unusedAssets: string[] = [];
  for (const asset of project.assets || []) {
    const cleanName = asset.name ? asset.name.replace(/\.[^/.]+$/, '').toLowerCase() : '';
    const nameMatches =
      assetRefMap[asset.name] ||
      assetRefMap[asset.name.toLowerCase()] ||
      (cleanName ? assetRefMap[cleanName] : undefined);
    const idMatches = assetRefMap[asset.id] || assetRefMap[asset.id.toLowerCase()];
    const spriteKey = spriteAssetKey(asset);
    const spriteMatches = spriteKey ? spriteRefMap[spriteKey] : undefined;
    if (
      (!nameMatches || nameMatches.length === 0) &&
      (!idMatches || idMatches.length === 0) &&
      (!spriteMatches || spriteMatches.length === 0)
    ) {
      unusedAssets.push(asset.name);
    }
  }

  return {
    uncreatedCharacters,
    uncreatedAssets,
    unusedAssets,
    assetReferences: assetRefMap,
    characterReferences: charRefMap,
    uncreatedExpressions,
    expressionReferences: exprRefMap,
    uncreatedSprites,
    spriteReferences: spriteRefMap,
  };
}

export function checkAssetDeletionSafety(
  assetIdOrName: string,
  project: Project,
): DeletionSafetyResult {
  const target = (assetIdOrName || '').trim();
  if (!target) {
    return { safe: true, references: [] };
  }

  const matchedAsset = (project.assets || []).find(
    a => a.id === target || a.name === target || a.name.toLowerCase() === target.toLowerCase(),
  );

  const report = scanActiveReconciliation(project);

  const refsByName =
    report.assetReferences[target] || report.assetReferences[target.toLowerCase()] || [];
  let refsByMatchedName: ScriptReference[] = [];
  let refsByMatchedId: ScriptReference[] = [];

  if (matchedAsset) {
    const cleanName = matchedAsset.name
      ? matchedAsset.name.replace(/\.[^/.]+$/, '').toLowerCase()
      : '';
    refsByMatchedName = [
      ...(report.assetReferences[matchedAsset.name] || []),
      ...(report.assetReferences[matchedAsset.name.toLowerCase()] || []),
      ...(cleanName ? report.assetReferences[cleanName] || [] : []),
    ];
    refsByMatchedId =
      report.assetReferences[matchedAsset.id] ||
      report.assetReferences[matchedAsset.id.toLowerCase()] ||
      [];
  }

  let refsBySprite: ScriptReference[] = [];
  if (matchedAsset && (matchedAsset.category === 'sprite' || matchedAsset.tag)) {
    const tagLower = (matchedAsset.tag || '').trim().toLowerCase();
    const variantLower = (matchedAsset.variant || 'default').trim().toLowerCase();
    const compositeKey = `${tagLower}.${variantLower}`;
    refsBySprite = [
      ...(report.spriteReferences?.[compositeKey] || []),
      ...(variantLower === 'default' ? report.spriteReferences?.[tagLower] || [] : []),
    ];
  }

  const allRefs = [...refsByName, ...refsByMatchedName, ...refsByMatchedId, ...refsBySprite];
  const uniqueRefs: ScriptReference[] = [];
  const seen = new Set<string>();

  for (const r of allRefs) {
    const key = `${r.file}:${r.line}`;
    if (!seen.has(key)) {
      seen.add(key);
      uniqueRefs.push(r);
    }
  }

  // Quét thêm tham chiếu chéo từ Character Sprites nếu có legacy project
  const legacyChars: Array<{ id?: string; name?: string; sprites?: Record<string, string> }> =
    (
      project as unknown as {
        characters?: Array<{ id?: string; name?: string; sprites?: Record<string, string> }>;
      }
    ).characters || [];
  const clean = target.toLowerCase();
  const matchedId = matchedAsset?.id?.toLowerCase();
  const matchedName = matchedAsset?.name?.toLowerCase();
  const spriteRefs: ScriptReference[] = [];

  for (const char of legacyChars) {
    for (const [, spriteRef] of Object.entries(char.sprites || {})) {
      if (!spriteRef) continue;
      const refLower = String(spriteRef).trim().toLowerCase();
      if (
        spriteRef === target ||
        refLower === clean ||
        (matchedId && refLower === matchedId) ||
        (matchedName && refLower === matchedName)
      ) {
        spriteRefs.push({
          file: `Character: ${char.name || char.id || 'unnamed'}`,
          line: 1,
          type: 'inspect',
        });
      }
    }
  }

  const totalRefs = [...uniqueRefs, ...spriteRefs];

  if (totalRefs.length > 0) {
    const assetDisplayName = matchedAsset?.name || target;
    return {
      safe: false,
      references: totalRefs,
      error: `Cannot delete asset '${assetDisplayName}': it is referenced in ${totalRefs.length} place(s).`,
    };
  }

  return {
    safe: true,
    references: [],
  };
}
