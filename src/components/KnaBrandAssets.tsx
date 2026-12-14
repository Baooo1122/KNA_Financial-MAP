import React from 'react';

/**
 * Tài sản nhận diện #1: Biểu trưng khối K Capital · KNA Group (Monogram Mark).
 */
export function KnaMonogramMark({
  className = 'w-8 h-8',
  inverted = false,
}: {
  className?: string;
  inverted?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Biểu trưng K Capital · KNA Group"
    >
      <rect
        width="40"
        height="40"
        rx="8"
        fill={inverted ? '#142554' : '#0F1C3F'}
      />
      <rect
        x="1.25"
        y="1.25"
        width="37.5"
        height="37.5"
        rx="6.75"
        stroke="#2FD0B2"
        strokeOpacity={inverted ? '0.45' : '0.28'}
        strokeWidth="1.25"
      />
      {/* K Capital pillar */}
      <path
        d="M11 10.5V29.5M11 20L20.5 10.5M15.2 16L22.2 29.5"
        stroke="#FFFFFF"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* KNA rising jade peak */}
      <path
        d="M24.8 29.5L28.8 11.2L32.8 29.5"
        stroke="#2FD0B2"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M26 23.6H31.6"
        stroke="#2FD0B2"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Tài sản nhận diện #2: Khóa logo ngang đồng thương hiệu K Capital · KNA Group.
 */
export function KnaHorizontalLockup({
  className = '',
  inverted = false,
}: {
  className?: string;
  inverted?: boolean;
}) {
  return (
    <div className={`flex items-center gap-2.5 select-none ${className}`}>
      <KnaMonogramMark className="w-8 h-8 shrink-0" inverted={inverted} />
      <div className="min-w-0 leading-none">
        <div
          className={`font-editorial text-[15px] font-semibold tracking-tight whitespace-nowrap ${
            inverted ? 'text-white' : 'text-[#0F1C3F]'
          }`}
        >
          K Capital{' '}
          <span className={inverted ? 'text-[#2FD0B2] italic font-medium' : 'text-[#208D79] italic font-medium'}>
            · KNA Group
          </span>
        </div>
        <div
          className={`mt-1 text-[11px] font-medium whitespace-nowrap ${
            inverted ? 'text-[#BECCF0]' : 'text-[#475569]'
          }`}
        >
          Finance Hub · Quản trị dòng tiền
        </div>
      </div>
    </div>
  );
}

/**
 * Tài sản nhận diện #3: Huy hiệu chứng từ & xuất Sheet Master (Official Ledger Seal).
 */
export function KnaDocumentSeal({ className = 'w-10 h-10' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Huy hiệu chứng từ K Capital · KNA Group"
    >
      <rect x="2" y="2" width="44" height="44" rx="10" fill="#EEFBF9" stroke="#208D79" strokeOpacity="0.28" strokeWidth="1.5" />
      <rect x="8" y="8" width="32" height="32" rx="6" fill="#0F1C3F" />
      <path
        d="M16 17H32M16 23H26M16 29H22"
        stroke="#FFFFFF"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <circle cx="30" cy="29" r="5.2" fill="#208D79" />
      <path
        d="M27.8 29L29.3 30.5L32.4 27.4"
        stroke="#FFFFFF"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Tài sản nhận diện #4: Ký hiệu pháp nhân hình học (Legal Entity Glyph).
 */
export function KnaEntityGlyph({
  entityId,
  className = 'w-6 h-6',
}: {
  entityId: string;
  className?: string;
}) {
  const palette =
    entityId === 'KNA-HOLDINGS'
      ? { bg: '#0F1C3F', fg: '#FFFFFF', accent: '#2FD0B2', code: 'K' }
      : entityId === 'KNA-TRADING'
        ? { bg: '#142554', fg: '#FFFFFF', accent: '#5B7DD8', code: 'T' }
        : entityId === 'KNA-SERVICES'
          ? { bg: '#165D50', fg: '#FFFFFF', accent: '#2FD0B2', code: 'S' }
          : { bg: '#1C3475', fg: '#FFFFFF', accent: '#BECCF0', code: 'G' };

  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="28" height="28" rx="6" fill={palette.bg} />
      <rect
        x="1.75"
        y="1.75"
        width="24.5"
        height="24.5"
        rx="4.5"
        stroke={palette.accent}
        strokeOpacity="0.48"
        strokeWidth="1"
      />
      <text
        x="14"
        y="18.2"
        textAnchor="middle"
        fill={palette.fg}
        fontSize="12"
        fontWeight="700"
        fontFamily="Plus Jakarta Sans, sans-serif"
      >
        {palette.code}
      </text>
    </svg>
  );
}
