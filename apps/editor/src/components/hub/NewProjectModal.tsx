import React, { useId, useRef, useState } from 'react';
import { CreateProjectParams } from '../../core/contracts/repository';
import { Modal } from '../common/Modal';

export interface NewProjectModalProps {
  isOpen: boolean;
  isSubmitting?: boolean;
  onClose: () => void;
  onCreate?: (params: CreateProjectParams) => Promise<void> | void;
  onSubmit?: (params: CreateProjectParams) => Promise<void> | void;
}

export type AspectPreset = '16:9' | '9:16' | '4:3' | 'custom';

export const PRESET_RESOLUTIONS: Record<
  Exclude<AspectPreset, 'custom'>,
  { width: number; height: number; orientation: 'landscape' | 'portrait'; label: string }
> = {
  '16:9': {
    width: 1920,
    height: 1080,
    orientation: 'landscape',
    label: 'Landscape 16:9 (1920 × 1080)',
  },
  '9:16': {
    width: 1080,
    height: 1920,
    orientation: 'portrait',
    label: 'Portrait 9:16 (1080 × 1920) - Mobile',
  },
  '4:3': { width: 1024, height: 768, orientation: 'landscape', label: 'Classic 4:3 (1024 × 768)' },
};

const INPUT_CLASS =
  'h-8 w-full rounded-[6px] border border-tf-input-border bg-tf-canvas px-2.5 text-tf-sm text-tf-ink placeholder:text-tf-muted focus:outline-none';
const LABEL_CLASS = 'block text-tf-sm font-bold text-tf-ink-2';

export const NewProjectModal: React.FC<NewProjectModalProps> = ({
  isOpen,
  isSubmitting = false,
  onClose,
  onCreate,
  onSubmit,
}) => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [preset, setPreset] = useState<AspectPreset>('16:9');
  const [width, setWidth] = useState<number | string>(1920);
  const [height, setHeight] = useState<number | string>(1080);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);

  const formId = useId();
  const nameInputId = useId();
  const aspectSelectId = useId();
  const widthInputId = useId();
  const heightInputId = useId();
  const descInputId = useId();
  const nameInputRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);

  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen);
    if (isOpen) {
      setTitle('');
      setDescription('');
      setPreset('16:9');
      setWidth(1920);
      setHeight(1080);
      setError(null);
      setSubmitting(false);
      submittingRef.current = false;
    }
  }

  const handlePresetChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const nextPreset = e.target.value as AspectPreset;
    setPreset(nextPreset);
    if (nextPreset !== 'custom') {
      const res = PRESET_RESOLUTIONS[nextPreset];
      setWidth(res.width);
      setHeight(res.height);
    }
    setError(null);
  };

  const submitProject = async () => {
    if (submittingRef.current || submitting || isSubmitting) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('Project name is required');
      return;
    }
    if (trimmedTitle.length > 60) {
      setError('Project name must be between 1 and 60 characters.');
      return;
    }

    let numWidth = typeof width === 'number' ? width : Number(width);
    let numHeight = typeof height === 'number' ? height : Number(height);

    if (preset === 'custom') {
      if (
        width === '' ||
        height === '' ||
        String(width).trim() === '' ||
        String(height).trim() === '' ||
        isNaN(numWidth) ||
        isNaN(numHeight) ||
        !Number.isInteger(numWidth) ||
        !Number.isInteger(numHeight)
      ) {
        setError('Resolution dimensions must be integers');
        return;
      }
      if (numWidth < 320 || numHeight < 240) {
        setError('Minimum resolution is 320x240');
        return;
      }
      if (numWidth > 3840 || numHeight > 2160) {
        setError('Maximum resolution is 3840x2160 (4K UHD)');
        return;
      }
    } else {
      const res = PRESET_RESOLUTIONS[preset];
      numWidth = res.width;
      numHeight = res.height;
    }

    try {
      submittingRef.current = true;
      setSubmitting(true);
      setError(null);
      const orientation = numWidth >= numHeight ? 'landscape' : 'portrait';
      const submitHandler = onCreate ?? onSubmit;
      if (submitHandler) {
        await submitHandler({
          title: trimmedTitle,
          description: description.trim() || undefined,
          displaySettings: {
            width: numWidth,
            height: numHeight,
            orientation,
            lockAspectRatio: true,
          },
        });
      }
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitProject();
  };

  const busy = submitting || isSubmitting;
  const presetIsResolutionError =
    preset === 'custom' && Boolean(error?.toLowerCase().includes('resolution'));

  return (
    <Modal
      isOpen={isOpen}
      title="Create New Project"
      onClose={onClose}
      canClose={!busy}
      initialFocus={nameInputRef}
      size="md"
      testId="modal-new-project"
      footer={
        <>
          <button
            type="button"
            data-testid="btn-cancel-create-project"
            onClick={onClose}
            disabled={busy}
            className="h-8 rounded-[7px] border border-tf-border-strong bg-tf-card px-3 text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            form={formId}
            data-testid="btn-confirm-create-project"
            disabled={busy}
            onClick={e => {
              e.preventDefault();
              void submitProject();
            }}
            className="h-8 rounded-[7px] border border-tf-apricot bg-tf-apricot px-3.5 text-tf-sm font-bold text-tf-apricot-on hover:bg-tf-apricot-hover disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            {busy ? 'Creating...' : 'Create Project'}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="flex flex-col gap-3.5">
        <div className="flex flex-col gap-1">
          <label htmlFor={nameInputId} className={LABEL_CLASS}>
            Project Name <span className="text-tf-danger">*</span>
          </label>
          <input
            ref={nameInputRef}
            id={nameInputId}
            type="text"
            data-testid="input-project-name"
            value={title}
            onChange={e => {
              setTitle(e.target.value);
              if (error) setError(null);
            }}
            placeholder="e.g. My First Visual Novel"
            className={INPUT_CLASS}
          />
          {error && !presetIsResolutionError && (
            <p
              data-testid="error-project-name"
              className="m-0 text-tf-xs font-semibold text-tf-danger-fg"
            >
              {error}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={aspectSelectId} className={LABEL_CLASS}>
            Aspect Ratio &amp; Resolution
          </label>
          <select
            id={aspectSelectId}
            data-testid="select-project-aspect"
            value={preset}
            onChange={handlePresetChange}
            className={INPUT_CLASS}
          >
            <option value="16:9">Landscape 16:9 (1920 × 1080)</option>
            <option value="9:16">Portrait 9:16 (1080 × 1920) - Mobile</option>
            <option value="4:3">Classic 4:3 (1024 × 768)</option>
            <option value="custom">Custom Resolution</option>
          </select>
        </div>

        {preset === 'custom' && (
          <div className="flex flex-col gap-1">
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <label htmlFor={widthInputId} className={LABEL_CLASS}>
                  Width (px)
                </label>
                <input
                  id={widthInputId}
                  type="number"
                  data-testid="input-project-width"
                  value={width}
                  onChange={e => {
                    setWidth(e.target.value);
                    if (error) setError(null);
                  }}
                  className={`${INPUT_CLASS} font-tf-mono tabular-nums`}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor={heightInputId} className={LABEL_CLASS}>
                  Height (px)
                </label>
                <input
                  id={heightInputId}
                  type="number"
                  data-testid="input-project-height"
                  value={height}
                  onChange={e => {
                    setHeight(e.target.value);
                    if (error) setError(null);
                  }}
                  className={`${INPUT_CLASS} font-tf-mono tabular-nums`}
                />
              </div>
            </div>
            {error && presetIsResolutionError && (
              <p
                data-testid="error-project-resolution"
                className="m-0 text-tf-xs font-semibold text-tf-danger-fg"
              >
                {error}
              </p>
            )}
          </div>
        )}

        <div className="flex flex-col gap-1">
          <label htmlFor={descInputId} className={LABEL_CLASS}>
            Description (Optional)
          </label>
          <textarea
            id={descInputId}
            data-testid="input-project-desc"
            rows={3}
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder="Brief summary or premise of your project..."
            className="w-full rounded-[6px] border border-tf-input-border bg-tf-canvas px-2.5 py-2 text-tf-sm text-tf-ink placeholder:text-tf-muted focus:outline-none"
          />
        </div>
      </form>
    </Modal>
  );
};
