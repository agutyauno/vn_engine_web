import type { AssetCategory } from '@vn-engine/shared-types';
import { IMAGE_EXTENSIONS, AUDIO_EXTENSIONS } from './assetImport';
import { removeDiacritics } from './text';

export { IMAGE_EXTENSIONS, AUDIO_EXTENSIONS };

export const ALLOWED_IMAGE_MIME = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/avif',
  'image/svg+xml',
];

export const ALLOWED_AUDIO_MIME = [
  'audio/mpeg',
  'audio/wav',
  'audio/ogg',
  'audio/mp4',
  'audio/aac',
  'audio/flac',
  'audio/x-m4a',
];

export interface AssetFileValidationResult {
  valid: boolean;
  error?: string;
  detectedType?: 'image' | 'audio';
  suggestedCategory?: AssetCategory;
  suggestedId?: string;
  fileExtension?: string;
}

export function slugifyAssetId(fileName: string): string {
  const base = fileName.includes('.') ? fileName.slice(0, fileName.lastIndexOf('.')) : fileName;
  let slug = removeDiacritics(base)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (!slug) {
    slug = 'asset';
  }

  if (/^[0-9]/.test(slug)) {
    slug = '_' + slug;
  }

  return slug;
}

export function parseSpriteFilename(filename: string): { tag: string; variant: string } {
  const base = filename.replace(/\.[^/.]+$/, '');
  const parts = base.split(/[_-]/);
  if (parts.length > 1) {
    return {
      tag: parts[0]!.toLowerCase(),
      variant: parts.slice(1).join('_').toLowerCase(),
    };
  }
  return { tag: base.toLowerCase(), variant: 'default' };
}

export function validateAssetFile(file: File, activeTab?: string): AssetFileValidationResult {
  const extMatch = file.name.match(/\.([a-zA-Z0-9]+)$/);
  const ext = extMatch && extMatch[1] ? extMatch[1].toLowerCase() : '';

  const isImageExt = (IMAGE_EXTENSIONS as readonly string[]).includes(ext);
  const isAudioExt = (AUDIO_EXTENSIONS as readonly string[]).includes(ext);

  const isImageMime = file.type ? ALLOWED_IMAGE_MIME.includes(file.type) : false;
  const isAudioMime = file.type ? ALLOWED_AUDIO_MIME.includes(file.type) : false;

  const isImage = isImageExt || isImageMime;
  const isAudio = isAudioExt || isAudioMime;

  if (isImage) {
    const slug = slugifyAssetId(file.name);
    let suggestedCategory: AssetCategory = 'background';
    if (activeTab === 'sprites' || slug.startsWith('sprite_') || slug.startsWith('char_')) {
      suggestedCategory = 'sprite';
    } else if (activeTab === 'ui' || slug.startsWith('ui_') || slug.startsWith('icon_')) {
      suggestedCategory = 'ui';
    }

    return {
      valid: true,
      detectedType: 'image',
      suggestedCategory,
      suggestedId: slug,
      fileExtension: ext,
    };
  }

  if (isAudio) {
    const slug = slugifyAssetId(file.name);
    let suggestedCategory: AssetCategory = 'bgm';
    if (slug.startsWith('sfx_') || slug.startsWith('sound_')) {
      suggestedCategory = 'sfx';
    } else if (slug.startsWith('voice_')) {
      suggestedCategory = 'voice';
    }

    return {
      valid: true,
      detectedType: 'audio',
      suggestedCategory,
      suggestedId: slug,
      fileExtension: ext,
    };
  }

  return {
    valid: false,
    error: `Unsupported file format "${ext || file.type || 'unknown'}". Choose an image or audio file.`,
  };
}
