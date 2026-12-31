import type { Instruction, Project } from '@vn-engine/shared-types';

function stripVnsExtension(name: string): string {
  return name.endsWith('.vns') ? name.slice(0, -4) : name;
}

/**
 * Phân giải tên scene entry từ `project.entryScene` (tên scene có trong `program`,
 * hoặc tên file `.vns` → scene đầu tiên khai báo trong file đó).
 */
export function resolveEntrySceneName(
  project: Pick<Project, 'entryScene' | 'files'>,
  program: Instruction[],
): string | undefined {
  if (!project.entryScene || typeof project.entryScene !== 'string') {
    return undefined;
  }
  const entry = project.entryScene.trim();
  if (!entry) {
    return undefined;
  }

  const sceneNames = new Set<string>();
  for (const inst of program) {
    if (inst.type === 'SCENE' && typeof inst.name === 'string' && inst.name) {
      sceneNames.add(inst.name);
    }
  }

  if (sceneNames.has(entry)) {
    return entry;
  }

  const targetFile = (project.files || []).find(f => {
    if (f.name === entry) return true;
    return stripVnsExtension(f.name) === stripVnsExtension(entry);
  });

  if (!targetFile) {
    return undefined;
  }

  const contentWithoutBlockComments = targetFile.content.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const rawLine of contentWithoutBlockComments.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('//') || line.startsWith('#')) {
      continue;
    }

    const match = rawLine.match(/^\s*scene\s+([A-Za-z_][A-Za-z0-9_]*)/);
    if (match && match[1]) {
      const sceneName = match[1];
      return sceneNames.has(sceneName) ? sceneName : undefined;
    }
  }

  return undefined;
}
