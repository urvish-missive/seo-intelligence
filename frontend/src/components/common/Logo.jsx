// frontend/src/components/common/Logo.jsx
// The SEO Intelligence logo: a search lens with rising results, the best one highlighted.
// public/favicon.svg is the same drawing; change both together.
import React from 'react';
import { ACCENT, BRAND } from '../../theme/colors.js';

export function LogoMark({ className = 'w-9 h-9' }) {
  return (
    <svg viewBox="0 0 64 64" className={`flex-shrink-0 ${className}`} aria-hidden="true">
      <rect width="64" height="64" rx="15" fill={BRAND[600]} />
      <g fill="none" strokeLinecap="round">
        <circle cx="28.5" cy="28.5" r="18" stroke="#fff" strokeWidth="5" />
        <path d="M42 42l9.5 9.5" stroke="#fff" strokeWidth="7" />
        <path d="M21 35v-4M28.5 35v-9" stroke="#fff" strokeWidth="4.5" />
        <path d="M36 35V21" stroke={ACCENT[400]} strokeWidth="4.5" />
      </g>
    </svg>
  );
}

/** Mark and name side by side. */
export default function Logo({ onDark = false }) {
  return (
    <div className="flex items-center gap-3">
      <LogoMark />
      <div className="leading-tight">
        <span className={`block font-bold tracking-tight text-base ${onDark ? 'text-white' : 'text-surface-900'}`}>
          SEO <span className={onDark ? 'text-brand-300' : 'text-brand-600'}>Intelligence</span>
        </span>
        <span className={`block text-2xs font-medium ${onDark ? 'text-brand-300/80' : 'text-surface-500'}`}>Search and traffic insights</span>
      </div>
    </div>
  );
}
