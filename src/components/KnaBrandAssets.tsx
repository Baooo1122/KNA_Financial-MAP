import React, { useState } from 'react';

export const BRAND_LOGO_PATHS = {
  knaGroup: '/assets/aistudio/02_KNAGROUP_main_a9424e27.png',
  knaEcosystemBanner: '/assets/aistudio/01_KNAGROUP_ecosystem_banner_12c6fe1b.png',
  kCapital: '/assets/aistudio/04_K-Capital_40e99fe7.png',
  knaLaw: '/assets/aistudio/03_KNALaw_3a220050.png',
  nsc: '/assets/aistudio/logo-NSC-1200x600_a102c149.png',
  viGiaoDuc: '/assets/aistudio/06_Vi-Giao-Duc_cc0ab2cf.png',
  kAcademy: '/assets/aistudio/05_K-Academy_4ad7383c.png',
} as const;

export interface KnaEcosystemUnitMeta {
  id: string;
  code: string;
  name: string;
  shortName: string;
  tagline: string;
  logoSrc: string;
  accentColor: string;
}

export const KNA_ECOSYSTEM_UNITS: KnaEcosystemUnitMeta[] = [
  {
    id: 'KNA-LAW',
    code: 'KNALAW',
    name: 'Công ty Luật KNA Law',
    shortName: 'KNA Law',
    tagline: 'Pháp lý & Tư vấn doanh nghiệp',
    logoSrc: BRAND_LOGO_PATHS.knaLaw,
    accentColor: '#15604A',
  },
  {
    id: 'KNA-NSC',
    code: 'NSC',
    name: 'National Smart Connect (NSC)',
    shortName: 'NSC',
    tagline: 'National Smart Connect',
    logoSrc: BRAND_LOGO_PATHS.nsc,
    accentColor: '#232B78',
  },
  {
    id: 'KNA-VGD',
    code: 'VGD',
    name: 'Vì Giáo Dục',
    shortName: 'Vì Giáo Dục',
    tagline: 'Nâng tầm thế hệ trẻ',
    logoSrc: BRAND_LOGO_PATHS.viGiaoDuc,
    accentColor: '#1D95D1',
  },
  {
    id: 'K-CAPITAL',
    code: 'KCAP',
    name: 'K Capital — Tài chính & Đầu tư',
    shortName: 'K Capital',
    tagline: 'Nhà đồng hành chiến lược',
    logoSrc: BRAND_LOGO_PATHS.kCapital,
    accentColor: '#DF8B42',
  },
  {
    id: 'K-ACADEMY',
    code: 'KAC',
    name: 'K Academy — Business Training',
    shortName: 'K Academy',
    tagline: 'Đào tạo doanh nghiệp',
    logoSrc: BRAND_LOGO_PATHS.kAcademy,
    accentColor: '#232B78',
  },
];

function normalizeForMatch(input?: string): string {
  if (!input) return '';
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

/**
 * Tự động ánh xạ mã/tên pháp nhân sang logo chính thức trong hệ sinh thái KNA Group.
 */
export function resolveEntityBrandLogo(
  entityId: string,
  entityName?: string,
): { src: string; alt: string; accent: string } | null {
  const hay = `${normalizeForMatch(entityId)} ${normalizeForMatch(entityName)}`;

  if (hay.includes('law') || hay.includes('luat') || hay.includes('phap ly')) {
    return { src: BRAND_LOGO_PATHS.knaLaw, alt: 'Công ty Luật TNHH MTV KNA', accent: '#15604A' };
  }
  if (hay.includes('tu van') || hay.includes('consulting') || hay.includes('kna-tv')) {
    return { src: BRAND_LOGO_PATHS.knaGroup, alt: 'Công ty TNHH Tư vấn KNA', accent: '#232B78' };
  }
  if (hay.includes('nsc') || hay.includes('smart connect') || hay.includes('trading')) {
    return { src: BRAND_LOGO_PATHS.nsc, alt: 'NSC — National Smart Connect', accent: '#232B78' };
  }
  if (hay.includes('giao duc') || hay.includes('vgd') || hay.includes('education')) {
    return { src: BRAND_LOGO_PATHS.viGiaoDuc, alt: 'Vì Giáo Dục', accent: '#1D95D1' };
  }
  if (hay.includes('capital') || hay.includes('kcap') || hay.includes('tai chinh')) {
    return { src: BRAND_LOGO_PATHS.kCapital, alt: 'K Capital', accent: '#DF8B42' };
  }
  if (hay.includes('academy') || hay.includes('kac') || hay.includes('training') || hay.includes('dao tao')) {
    return { src: BRAND_LOGO_PATHS.kAcademy, alt: 'K Academy', accent: '#232B78' };
  }
  if (hay.includes('services') || hay.includes('dich vu')) {
    return { src: BRAND_LOGO_PATHS.knaLaw, alt: 'KNA Law', accent: '#15604A' };
  }
  if (hay.includes('kna') || hay.includes('holdings') || hay.includes('group')) {
    return { src: BRAND_LOGO_PATHS.knaGroup, alt: 'KNA Group', accent: '#232B78' };
  }
  return null;
}

/**
 * Khóa logo chính KNA Group đặt ở đầu thanh điều hướng (khung trắng sạch trên nền xanh tím than #232B78).
 */
export function KnaHorizontalLockup({
  className = '',
  inverted = false,
  compact = false,
}: {
  className?: string;
  inverted?: boolean;
  compact?: boolean;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className={`select-none ${className}`}>
      <div
        className={`rounded-xl bg-white flex items-center justify-center transition-colors ${
          inverted
            ? 'px-3 py-2 shadow-xs border border-white/80'
            : 'px-3 py-2 border border-[#DCE2F2]'
        }`}
      >
        {!imgFailed ? (
          <img
            src={BRAND_LOGO_PATHS.knaGroup}
            alt="KNA Group — Kiến tạo giá trị - Phát triển bền vững"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className={`${compact ? 'h-7' : 'h-9'} w-auto max-w-full object-contain`}
          />
        ) : (
          <span className="font-bold tracking-tight text-[#232B78] text-base">
            KNA <span className="text-[#DF8B42] font-semibold">GROUP</span>
          </span>
        )}
      </div>
      {!compact && (
        <div
          className={`mt-2 flex items-center justify-between gap-2 text-[11px] font-medium px-0.5 ${
            inverted ? 'text-[#C8D3F5]' : 'text-[#475569]'
          }`}
        >
          <span className="truncate">Finance Hub · Quản trị dòng tiền</span>
        </div>
      )}
    </div>
  );
}

/**
 * Chữ ký thương hiệu K Capital ("Phát triển & vận hành bởi K Capital") cho chân sidebar và chân trang đăng nhập.
 */
export function KCapitalSignature({
  className = '',
  inverted = false,
  caption = 'Phát triển bởi đơn vị tài chính',
}: {
  className?: string;
  inverted?: boolean;
  caption?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className={`select-none ${className}`}>
      <p
        className={`text-[10px] font-medium mb-1.5 ${
          inverted ? 'text-[#B5C3ED]' : 'text-[#64748B]'
        }`}
      >
        {caption}
      </p>
      <div
        className={`rounded-lg bg-white px-2.5 py-1.5 flex items-center justify-center ${
          inverted ? 'border border-white/80' : 'border border-[#DCE2F2]'
        }`}
      >
        {!imgFailed ? (
          <img
            src={BRAND_LOGO_PATHS.kCapital}
            alt="K Capital — Nhà đồng hành chiến lược"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-6 w-auto max-w-full object-contain"
          />
        ) : (
          <span className="font-editorial font-semibold text-sm text-[#232B78]">
            K Cap<span className="text-[#DF8B42]">i</span>tal
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * Dải hiển thị hệ sinh thái 5 đơn vị thành viên KNA Group (dùng trên màn hình đăng nhập & giới thiệu).
 */
export function KnaEcosystemStrip({
  className = '',
  title = 'Hệ sinh thái thành viên KNA Group',
}: {
  className?: string;
  title?: string;
}) {
  const [failedMap, setFailedMap] = useState<Record<string, boolean>>({});

  return (
    <div className={`space-y-3 ${className}`}>
      <p className="text-xs font-medium text-[#64748B] text-center">{title}</p>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 items-center">
        {KNA_ECOSYSTEM_UNITS.map((unit) => (
          <div
            key={unit.id}
            title={`${unit.shortName} · ${unit.tagline}`}
            className="h-12 px-2.5 py-2 rounded-lg bg-white border border-[#DCE2F2] flex items-center justify-center"
          >
            {!failedMap[unit.id] ? (
              <img
                src={unit.logoSrc}
                alt={unit.name}
                referrerPolicy="no-referrer"
                onError={() => setFailedMap((prev) => ({ ...prev, [unit.id]: true }))}
                className="max-h-7 w-auto max-w-full object-contain"
              />
            ) : (
              <span className="text-xs font-semibold text-[#232B78] truncate">{unit.shortName}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Biểu tượng nhận diện pháp nhân/đơn vị thành viên (hiển thị logo chính thức trên khung trắng gọn).
 */
export function KnaEntityGlyph({
  entityId,
  entityName,
  className = 'h-7 w-14',
}: {
  entityId: string;
  entityName?: string;
  className?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const resolved = resolveEntityBrandLogo(entityId, entityName);

  if (resolved && !imgFailed) {
    return (
      <span
        className={`inline-flex items-center justify-center rounded-md bg-white border border-[#DCE2F2] px-1.5 py-0.5 shrink-0 ${className}`}
        title={entityName || resolved.alt}
      >
        <img
          src={resolved.src}
          alt={resolved.alt}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="max-h-full max-w-full object-contain"
        />
      </span>
    );
  }

  const fallbackCode = (entityName || entityId || 'K').trim().slice(0, 2).toUpperCase();
  return (
    <span
      className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-[#232B78] text-white text-[11px] font-bold tracking-tight shrink-0 border border-[#DF8B42]/40"
      aria-hidden="true"
    >
      {fallbackCode}
    </span>
  );
}

/**
 * Huy hiệu chứng từ đồng bộ K Capital · KNA Group.
 */
export function KnaDocumentSeal({ className = 'w-10 h-10' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Huy hiệu chứng từ KNA Group · K Capital"
    >
      <rect
        x="2"
        y="2"
        width="44"
        height="44"
        rx="10"
        fill="#EDF7FD"
        stroke="#1D95D1"
        strokeOpacity="0.32"
        strokeWidth="1.5"
      />
      <rect x="8" y="8" width="32" height="32" rx="6" fill="#232B78" />
      <path
        d="M16 17H32M16 23H26M16 29H22"
        stroke="#FFFFFF"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <circle cx="30" cy="29" r="5.2" fill="#DF8B42" />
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
