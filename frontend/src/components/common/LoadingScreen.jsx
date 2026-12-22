// frontend/src/components/common/LoadingScreen.jsx
import React from 'react';

export default function LoadingScreen() {
  return (
    <div className="fixed inset-0 flex items-center justify-center bg-surface-50">
      <div className="flex flex-col items-center gap-4">
        <div className="w-10 h-10 border-4 border-brand-200 border-t-brand-600 rounded-full animate-spin" />
        <p className="text-sm text-surface-500 font-medium">Loading SEO Intelligence…</p>
      </div>
    </div>
  );
}
