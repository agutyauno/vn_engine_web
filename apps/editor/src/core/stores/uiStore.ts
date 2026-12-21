import { create } from 'zustand';
import type { AssetCategory } from '@vn-engine/shared-types';

export type PendingNavigationTarget =
  | { type: 'project-hub' }
  | { type: 'close-tab'; fileId: string }
  | { type: 'switch-tab'; fileId: string };

export type AssetSortOption = 'name_asc' | 'name_desc' | 'size_desc' | 'size_asc';

export interface AssetLibraryFilter {
  query: string;
  category: AssetCategory | 'all';
  unusedOnly: boolean;
  sort: AssetSortOption;
}

export type SidebarTab = 'scripts' | 'assets';

export type StageMode = 'code' | 'split' | 'route';

export interface EditorUIStoreState {
  // Layout Dimensions (Persisted in localStorage)
  navWidth: number; // Default: 260px (Range: 200px - 450px)
  previewWidth: number; // Default: 440px (Range: 320px - 720px)
  drawerHeight: number; // Default: 200px (Range: 120px - 480px)
  stageMode: StageMode; // Default: 'code'
  routePaneWidth: number; // Default: 480px (Min: 320px)

  // Workspace Navigation
  activeTab: SidebarTab | null;
  lastSidebarTab: SidebarTab;
  assetLibraryFilter: AssetLibraryFilter;
  openFileIds: string[];
  activeFileId: string | null;
  isDrawerOpen: boolean;
  cursorJumpTarget: { line: number; col: number } | null;
  previewStartMode: 'title' | 'scene';

  // Modal Visibility & Navigation Guard
  isSettingsOpen: boolean;
  isShortcutsOpen: boolean;
  isUnsavedModalOpen: boolean;
  pendingNavigationTarget: PendingNavigationTarget | null;
  lightboxImageUrl: string | null;

  // Core Actions
  setNavWidth: (width: number) => void;
  setPreviewWidth: (width: number) => void;
  setDrawerHeight: (height: number) => void;
  setStageMode: (mode: StageMode) => void;
  setRoutePaneWidth: (width: number) => void;
  clampCompositeBounds: () => void;
  resetDimensions: () => void;

  setPreviewStartMode: (mode: 'title' | 'scene') => void;

  setActiveTab: (tab: SidebarTab | null) => void;
  toggleSidebar: () => void;
  setAssetLibraryFilter: (patch: Partial<AssetLibraryFilter>) => void;
  selectTab: (fileId: string) => void;
  closeTab: (fileId: string) => void;

  toggleDrawer: () => void;
  setDrawerOpen: (open: boolean) => void;
  setCursorJumpTarget: (target: { line: number; col: number } | null) => void;

  toggleSettings: () => void;
  setSettingsOpen: (open: boolean) => void;
  toggleShortcuts: () => void;
  setShortcutsOpen: (open: boolean) => void;
  setLightboxImageUrl: (url: string | null) => void;

  triggerUnsavedGuard: (target: PendingNavigationTarget) => void;
  resolveUnsavedGuard: (proceed: boolean) => void;
}

const STORAGE_KEY = 'vn_editor_layout_dims';

interface PersistedLayout {
  navWidth: number;
  previewWidth: number;
  drawerHeight: number;
  sidebarCollapsed: boolean;
  lastSidebarTab: SidebarTab;
  stageMode: StageMode;
  routePaneWidth: number;
}

function isSidebarTab(value: unknown): value is SidebarTab {
  return value === 'scripts' || value === 'assets';
}

function isStageMode(value: unknown): value is StageMode {
  return value === 'code' || value === 'split' || value === 'route';
}

function getInitialLayout(): PersistedLayout {
  const defaults: PersistedLayout = {
    navWidth: 260,
    previewWidth: 440,
    drawerHeight: 200,
    sidebarCollapsed: false,
    lastSidebarTab: 'scripts',
    stageMode: 'code',
    routePaneWidth: 480,
  };
  if (typeof window === 'undefined' || !window.localStorage) {
    return defaults;
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return defaults;
    }
    const obj = parsed as Record<string, unknown>;
    return {
      navWidth: typeof obj.navWidth === 'number' ? obj.navWidth : defaults.navWidth,
      previewWidth: typeof obj.previewWidth === 'number' ? obj.previewWidth : defaults.previewWidth,
      drawerHeight: typeof obj.drawerHeight === 'number' ? obj.drawerHeight : defaults.drawerHeight,
      sidebarCollapsed:
        typeof obj.sidebarCollapsed === 'boolean'
          ? obj.sidebarCollapsed
          : defaults.sidebarCollapsed,
      lastSidebarTab: isSidebarTab(obj.lastSidebarTab)
        ? obj.lastSidebarTab
        : defaults.lastSidebarTab,
      stageMode: isStageMode(obj.stageMode) ? obj.stageMode : defaults.stageMode,
      routePaneWidth:
        typeof obj.routePaneWidth === 'number' &&
        Number.isFinite(obj.routePaneWidth) &&
        obj.routePaneWidth >= 320
          ? obj.routePaneWidth
          : defaults.routePaneWidth,
    };
  } catch {
    return defaults;
  }
}

function persistLayout(layout: PersistedLayout): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }
}

function persistCurrentLayout(state: EditorUIStoreState): void {
  persistLayout({
    navWidth: state.navWidth,
    previewWidth: state.previewWidth,
    drawerHeight: state.drawerHeight,
    sidebarCollapsed: state.activeTab === null,
    lastSidebarTab: state.lastSidebarTab,
    stageMode: state.stageMode,
    routePaneWidth: state.routePaneWidth,
  });
}

const initialLayout = getInitialLayout();

export const initialUIState: Omit<
  EditorUIStoreState,
  | 'setNavWidth'
  | 'setPreviewWidth'
  | 'setDrawerHeight'
  | 'setStageMode'
  | 'setRoutePaneWidth'
  | 'clampCompositeBounds'
  | 'resetDimensions'
  | 'setActiveTab'
  | 'toggleSidebar'
  | 'setAssetLibraryFilter'
  | 'selectTab'
  | 'closeTab'
  | 'toggleDrawer'
  | 'setDrawerOpen'
  | 'setCursorJumpTarget'
  | 'toggleSettings'
  | 'setSettingsOpen'
  | 'toggleShortcuts'
  | 'setShortcutsOpen'
  | 'setLightboxImageUrl'
  | 'triggerUnsavedGuard'
  | 'resolveUnsavedGuard'
  | 'setPreviewStartMode'
> = {
  navWidth: initialLayout.navWidth,
  previewWidth: initialLayout.previewWidth,
  drawerHeight: initialLayout.drawerHeight,
  stageMode: initialLayout.stageMode,
  routePaneWidth: initialLayout.routePaneWidth,
  assetLibraryFilter: {
    query: '',
    category: 'all',
    unusedOnly: false,
    sort: 'name_asc',
  },
  activeTab: initialLayout.sidebarCollapsed ? null : initialLayout.lastSidebarTab,
  lastSidebarTab: initialLayout.lastSidebarTab,
  openFileIds: [],
  activeFileId: null,
  isDrawerOpen: false,
  cursorJumpTarget: null,
  isSettingsOpen: false,
  isShortcutsOpen: false,
  isUnsavedModalOpen: false,
  pendingNavigationTarget: null,
  lightboxImageUrl: null,
  previewStartMode: 'scene',
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function getMaxCombinedWidth(): number {
  if (typeof window !== 'undefined' && typeof window.innerWidth === 'number') {
    return Math.max(window.innerWidth - 400, 520);
  }
  return 1520;
}

export const useEditorUIStore = create<EditorUIStoreState>((set, get) => ({
  ...initialUIState,

  setNavWidth: width => {
    const maxCombined = getMaxCombinedWidth();
    const maxNavAllowed = Math.max(200, Math.min(450, maxCombined - 320));
    const clampedNav = clamp(width, 200, maxNavAllowed);
    const currentPreview = get().previewWidth;

    let adjustedPreview = currentPreview;
    if (clampedNav + currentPreview > maxCombined) {
      adjustedPreview = clamp(maxCombined - clampedNav, 320, 720);
    }

    set({ navWidth: clampedNav, previewWidth: adjustedPreview });
    persistCurrentLayout(get());
  },

  setPreviewWidth: width => {
    const maxCombined = getMaxCombinedWidth();
    const maxPreviewAllowed = Math.max(320, Math.min(720, maxCombined - 200));
    const clampedPreview = clamp(width, 320, maxPreviewAllowed);
    const currentNav = get().navWidth;

    let adjustedNav = currentNav;
    if (currentNav + clampedPreview > maxCombined) {
      adjustedNav = clamp(maxCombined - clampedPreview, 200, 450);
    }

    set({ previewWidth: clampedPreview, navWidth: adjustedNav });
    persistCurrentLayout(get());
  },

  setDrawerHeight: height => {
    const clamped = clamp(height, 120, 480);
    set({ drawerHeight: clamped });
    persistCurrentLayout(get());
  },

  setStageMode: mode => {
    set({ stageMode: mode });
    persistCurrentLayout(get());
  },

  setRoutePaneWidth: width => {
    const clamped = Number.isFinite(width) ? Math.max(320, width) : 480;
    set({ routePaneWidth: clamped });
    persistCurrentLayout(get());
  },

  clampCompositeBounds: () => {
    const maxCombined = getMaxCombinedWidth();
    const currentNav = get().navWidth;
    const currentPreview = get().previewWidth;

    if (currentNav + currentPreview > maxCombined) {
      const clampedNav = clamp(currentNav, 200, Math.min(450, maxCombined - 320));
      const clampedPreview = clamp(maxCombined - clampedNav, 320, 720);
      set({ navWidth: clampedNav, previewWidth: clampedPreview });
      persistCurrentLayout(get());
    }
  },

  resetDimensions: () => {
    const defaults = { navWidth: 260, previewWidth: 440, drawerHeight: 200, routePaneWidth: 480 };
    set(defaults);
    persistCurrentLayout(get());
  },

  setPreviewStartMode: mode => set({ previewStartMode: mode }),

  setActiveTab: tab => {
    if (tab !== null) {
      set({ activeTab: tab, lastSidebarTab: tab });
      persistCurrentLayout(get());
    } else {
      set({ activeTab: null });
      persistCurrentLayout(get());
    }
  },

  toggleSidebar: () => {
    const current = get().activeTab;
    if (current !== null) {
      set({ activeTab: null, lastSidebarTab: current });
      persistCurrentLayout(get());
    } else {
      const nextTab = get().lastSidebarTab;
      set({ activeTab: nextTab });
      persistCurrentLayout(get());
    }
  },

  setAssetLibraryFilter: patch =>
    set(state => ({
      assetLibraryFilter: { ...state.assetLibraryFilter, ...patch },
    })),

  selectTab: fileId => {
    const { openFileIds } = get();
    if (!openFileIds.includes(fileId)) {
      set({
        openFileIds: [...openFileIds, fileId],
        activeFileId: fileId,
      });
    } else {
      set({ activeFileId: fileId });
    }
  },

  closeTab: fileId => {
    const { openFileIds, activeFileId } = get();
    const newOpenFileIds = openFileIds.filter(id => id !== fileId);

    let nextActiveId = activeFileId;
    if (activeFileId === fileId) {
      if (newOpenFileIds.length > 0) {
        const closedIndex = openFileIds.indexOf(fileId);
        const nextIndex = Math.max(0, closedIndex - 1);
        nextActiveId = newOpenFileIds[nextIndex] || null;
      } else {
        nextActiveId = null;
      }
    }

    set({
      openFileIds: newOpenFileIds,
      activeFileId: nextActiveId,
    });
  },

  toggleDrawer: () => set(state => ({ isDrawerOpen: !state.isDrawerOpen })),
  setDrawerOpen: open => set({ isDrawerOpen: open }),
  setCursorJumpTarget: target => set({ cursorJumpTarget: target }),

  toggleSettings: () => set(state => ({ isSettingsOpen: !state.isSettingsOpen })),
  setSettingsOpen: open => set({ isSettingsOpen: open }),
  toggleShortcuts: () => set(state => ({ isShortcutsOpen: !state.isShortcutsOpen })),
  setShortcutsOpen: open => set({ isShortcutsOpen: open }),
  setLightboxImageUrl: url => set({ lightboxImageUrl: url }),

  triggerUnsavedGuard: target => set({ pendingNavigationTarget: target, isUnsavedModalOpen: true }),
  resolveUnsavedGuard: () => set({ pendingNavigationTarget: null, isUnsavedModalOpen: false }),
}));
