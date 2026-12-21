# Common Components

## Overview

Shared visual foundation for TaleForge Studio: the modal frame, the toast host, and the icon set. Adheres to the monorepo's Clean Monochrome Iconography standard, providing standardized SVG icons with `stroke="currentColor"` or `fill="currentColor"`.

## Interface

- `Modal`: Shared modal frame (`ModalProps`: `isOpen`, `title`, `onClose?`, `canClose?`, `initialFocus?`, `size?: 'sm' | 'md' | 'lg'`, `footer?`, `testId?`, `closeButtonTestId?`) built on `useModalDialog`; renders nothing when closed, header with title and X button (hidden without `onClose`, disabled while `canClose` is false)
- `ToastHost`: Renders `useToastStore` toasts (at most `TOAST_MAX_VISIBLE`); error toasts use `role="alert"`, others `role="status"`; optional action button and dismiss button
- `IconProps`: SVG element props extending `React.SVGProps<SVGSVGElement>` with optional `size?: number | string`
- SVG Icon Components: `PlusIcon`, `MinusIcon`, `TrashIcon`, `CopyIcon`, `SaveIcon`, `FolderIcon`, `FileTextIcon`, `ImageIcon`, `SearchIcon`, `CloseIcon`, `XIcon`, `SettingsIcon`, `PlayIcon`, `ExternalLinkIcon`, `ChevronLeftIcon`, `EditIcon`, `AlertTriangleIcon`, `AlertCircleIcon`, `MusicIcon`, `TerminalIcon`, `SlidersIcon`, `InfoIcon`, `ChevronUpIcon`, `ChevronDownIcon`, `ZapIcon`, `CheckIcon`, `PauseIcon`, `RotateCcwIcon`, `DownloadIcon`, `UploadIcon`, `HelpCircleIcon`, `FlagIcon`

## Invariants

- 100% of UI icons must be monochrome vector SVGs using `currentColor` without hardcoded fill/stroke colors or OS emojis.
- All icons default to `size = 16` and forward standard SVG HTML attributes.
- `Modal` sets `role="dialog"`, `aria-modal="true"` and `aria-labelledby` (title id); clicking the backdrop never closes it.
- Components use only `tf-*` color tokens (TC-02 of TASK-editor-ui-redesign scans every `.tsx` under `components/`).

## Side Effects

- Icons: pure SVG rendering, no side effects.
- `Modal`: moves focus into the dialog on open and back to the opener on close; listens for Escape on `document` while open.

## Verification

- Run: `pnpm --filter @vn-engine/editor test`
