import { useEffect, useRef, useState } from 'react';
import { BookOpen, Compass, HeartHandshake, Leaf, Ship, Wrench } from 'lucide-react';
import type { NewsStory } from '../types/edition';

interface EditorialImageProps {
  src?: string;
  alt: string;
  motif?: NewsStory['accentMotif'];
  label?: string;
  className?: string;
  aspectClassName?: string;
}

const MOTIF_ICONS = {
  transit: Ship,
  canopy: Leaf,
  ledger: BookOpen,
  coastal: Compass,
  health: HeartHandshake,
  civic: Wrench,
} as const;

export function EditorialImage({
  src,
  alt,
  motif = 'ledger',
  label,
  className = '',
  aspectClassName = 'aspect-[4/3]',
}: EditorialImageProps) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const Icon = MOTIF_ICONS[motif] ?? BookOpen;

  useEffect(() => {
    setFailed(false);
    const el = imgRef.current;
    if (el && el.complete) {
      if (el.naturalWidth > 0) {
        setLoaded(true);
      } else {
        setFailed(true);
      }
    } else {
      setLoaded(false);
    }
  }, [src]);

  if (!src || failed) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`relative overflow-hidden bg-[#F1EFE9] dark:bg-[#191C21] border border-[#E2E0D8] dark:border-[#2A2E35] flex flex-col items-center justify-center text-center p-6 ${aspectClassName} ${className}`}
      >
        <div
          aria-hidden="true"
          className="absolute inset-4 border border-[#DEDCD4] dark:border-[#2D323A] pointer-events-none"
        />
        <Icon
          className="w-8 h-8 text-[#1B365D] dark:text-[#8EB2E6] stroke-[1.25] mb-3"
          aria-hidden="true"
        />
        <span className="font-serif text-sm italic text-[#52514C] dark:text-[#B6B4AC] max-w-[20ch]">
          {label ?? 'Archival illustration plate'}
        </span>
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden bg-[#EEEDE7] dark:bg-[#191C21] ${aspectClassName} ${className}`}
    >
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
        className={`w-full h-full object-cover transition-opacity duration-300 ${
          loaded ? 'opacity-100' : 'opacity-0'
        }`}
      />
      {!loaded && (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[#EEEDE7] dark:bg-[#191C21] animate-pulse"
        />
      )}
    </div>
  );
}
