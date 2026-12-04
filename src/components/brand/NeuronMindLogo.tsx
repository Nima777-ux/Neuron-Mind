import { useState } from 'react';

interface NeuronMindLogoProps {
  className?: string;
  variant?: 'emblem' | 'full';
}

export function NeuronMindLogo({
  className = 'h-9 w-9',
  variant = 'emblem',
}: NeuronMindLogoProps) {
  const [src, setSrc] = useState('/neuron-mind-logo.jpg');

  return (
    <span
      className={`inline-flex items-center justify-center overflow-hidden rounded-xl bg-[#040A20] dark:bg-[#1E1E22] border border-blue-400/25 dark:border-zinc-700 shadow-xs shrink-0 ${className}`}
    >
      <img
        src={src}
        alt="Neuron Mind"
        onError={() => {
          if (src !== '/pwa-192x192.png') {
            setSrc('/pwa-192x192.png');
          }
        }}
        className={
          variant === 'full'
            ? 'h-full w-full object-contain'
            : 'h-full w-full object-cover scale-[1.08]'
        }
      />
    </span>
  );
}

interface NeuronMindWordmarkProps {
  tone?: 'light-surface' | 'dark-surface';
  size?: 'sm' | 'md' | 'lg';
  text?: string;
}

export function NeuronMindWordmark({
  tone = 'light-surface',
  size = 'md',
  text = 'Neuron Mind',
}: NeuronMindWordmarkProps) {
  const sizeClass =
    size === 'lg'
      ? 'text-2xl lg:text-3xl tracking-[0.06em]'
      : size === 'sm'
      ? 'text-sm tracking-[0.04em]'
      : 'text-base sm:text-lg tracking-[0.05em]';

  const colorClass =
    tone === 'dark-surface' ? 'text-white' : 'text-[#0B1B3B] dark:text-zinc-100';

  return (
    <span className={`font-classic font-semibold leading-none select-none ${sizeClass} ${colorClass}`}>
      {text}
    </span>
  );
}
