import React from 'react';
import { Modal } from '../common/Modal';

export interface ShortcutsHelpModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface ShortcutItem {
  keys: string[];
  description: string;
}

const SHORTCUT_GROUPS: { group: string; items: ShortcutItem[] }[] = [
  {
    group: 'General & Navigation',
    items: [
      { keys: ['Ctrl + S'], description: 'Save current project and scripts' },
      { keys: ['Ctrl + ,'], description: 'Open Project Settings dialog' },
      { keys: ['?'], description: 'Open this Keyboard Shortcuts cheat-sheet' },
      { keys: ['Esc'], description: 'Close active modal dialog' },
    ],
  },
  {
    group: 'Editor & Layout',
    items: [
      { keys: ['Ctrl + B'], description: 'Toggle navigation sidebar' },
      { keys: ['Ctrl + `'], description: 'Toggle bottom Problems & Diagnostics drawer' },
      { keys: ['Alt + W'], description: 'Close current active script tab' },
    ],
  },
  {
    group: 'Script Editor',
    items: [{ keys: ['Ctrl + /'], description: 'Turn the current line into a comment, or back' }],
  },
  {
    group: 'Live Preview',
    items: [
      { keys: ['Ctrl + Enter', 'F5'], description: 'Play from the beginning' },
      { keys: ['Alt + F5'], description: 'Run from the cursor' },
    ],
  },
];

export const ShortcutsHelpModal: React.FC<ShortcutsHelpModalProps> = ({ isOpen, onClose }) => {
  return (
    <Modal
      isOpen={isOpen}
      title="Keyboard Shortcuts"
      onClose={onClose}
      size="md"
      testId="modal-shortcuts-help"
      closeButtonTestId="btn-close-shortcuts"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="h-8 rounded-[7px] border border-tf-border-strong bg-tf-card px-3.5 text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover cursor-pointer transition-colors"
        >
          Close
        </button>
      }
    >
      <div className="flex flex-col gap-4">
        {SHORTCUT_GROUPS.map(section => (
          <div key={section.group} className="flex flex-col gap-1.5">
            <h3 className="m-0 text-tf-xs font-bold uppercase tracking-wider text-tf-muted">
              {section.group}
            </h3>
            <div className="divide-y divide-tf-border rounded-[8px] border border-tf-border-strong bg-tf-sidetab">
              {section.items.map((item, idx) => (
                <div key={idx} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span className="text-tf-sm text-tf-ink">{item.description}</span>
                  <div className="flex shrink-0 items-center gap-1 font-tf-mono text-tf-xs">
                    {item.keys.map((k, kIdx) => (
                      <span key={kIdx} className="flex items-center gap-1">
                        {kIdx > 0 && <span className="text-tf-muted">or</span>}
                        <kbd className="rounded-[5px] border border-tf-border-strong bg-tf-canvas px-1.5 py-0.5 font-semibold text-tf-ink">
                          {k}
                        </kbd>
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
};
