import React, { useState, useEffect, useRef } from 'react';
import type { AssetRef } from '@vn-engine/shared-types';
import { PlayIcon, PauseIcon, CloseIcon } from '../common/Icons';

export interface StickyAudioPlayerProps {
  asset: AssetRef;
  onClose: () => void;
}

const CATEGORY_LABELS: Record<string, string> = {
  bgm: 'BGM',
  sfx: 'SFX',
  voice: 'Voice',
};

function formatTime(seconds: number): string {
  if (isNaN(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export const StickyAudioPlayer: React.FC<StickyAudioPlayerProps> = ({ asset, onClose }) => {
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const audio = new Audio(asset.storageUrl);
    audioRef.current = audio;

    const handleLoadedMetadata = () => {
      setDuration(audio.duration || 0);
    };

    const handleTimeUpdate = () => {
      setCurrentTime(audio.currentTime || 0);
    };

    const handleEnded = () => {
      setIsPlaying(false);
      setCurrentTime(0);
    };

    audio.addEventListener('loadedmetadata', handleLoadedMetadata);
    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('ended', handleEnded);

    const playPromise = audio.play();
    if (playPromise !== undefined) {
      playPromise
        .then(() => setIsPlaying(true))
        .catch(err => {
          console.warn('Playback error or blocked by policy:', err);
          setIsPlaying(false);
        });
    }

    return () => {
      audio.pause();
      audio.src = '';
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata);
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('ended', handleEnded);
      audioRef.current = null;
    };
  }, [asset.storageUrl]);

  const handleTogglePlay = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      const playPromise = audioRef.current.play();
      if (playPromise !== undefined) {
        playPromise
          .then(() => setIsPlaying(true))
          .catch(err => {
            console.warn('Playback error:', err);
            setIsPlaying(false);
          });
      }
    }
  };

  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const categoryLabel = CATEGORY_LABELS[asset.category];
  const timeText = `${formatTime(currentTime)} / ${formatTime(duration)}`;

  return (
    <div
      data-testid="sticky-audio-player"
      className="flex shrink-0 flex-col gap-1.5 border-t-2 border-tf-audio-accent bg-tf-audio-deck px-2.5 py-2 text-tf-xs text-tf-audio-ink"
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          data-testid="btn-sticky-player-toggle"
          aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
          title={isPlaying ? 'Pause' : 'Play'}
          draggable={false}
          onClick={handleTogglePlay}
          className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full border border-tf-audio-accent bg-tf-audio-accent text-tf-apricot-header-ink hover:bg-tf-apricot-header-hover hover:border-tf-apricot-header-hover cursor-pointer transition-colors"
        >
          {isPlaying ? <PauseIcon size={12} /> : <PlayIcon size={12} />}
        </button>

        <div className="flex min-w-0 flex-1 flex-col">
          <span
            data-testid="sticky-player-track-name"
            className="truncate font-tf-mono text-tf-sm font-semibold text-tf-audio-ink"
            title={asset.id}
          >
            {asset.id}
          </span>
          <span
            data-testid="sticky-player-duration"
            className="font-tf-mono text-tf-xs text-tf-audio-ink/90 tabular-nums"
          >
            {categoryLabel ? `${categoryLabel} · ${timeText}` : timeText}
          </span>
        </div>

        <button
          type="button"
          data-testid="btn-sticky-player-close"
          aria-label="Close audio player"
          title="Close audio player"
          draggable={false}
          onClick={onClose}
          className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full border border-tf-audio-ink/25 bg-tf-audio-ink/15 text-tf-audio-ink hover:bg-tf-audio-ink/25 cursor-pointer transition-colors"
        >
          <CloseIcon size={12} />
        </button>
      </div>

      <div
        data-testid="sticky-player-progress"
        className="h-[5px] w-full overflow-hidden rounded-full bg-tf-audio-ink/20"
      >
        <div
          className="h-full rounded-full bg-tf-audio-accent transition-[width] duration-100"
          style={{ width: `${progressPct}%` }}
        />
      </div>
    </div>
  );
};
