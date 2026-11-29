// 内联 SVG 图标集：统一 16px 线宽 1.6，继承 currentColor。
interface P {
  size?: number;
}
const base = (size: number) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
});

export const IconSnow = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M12 2v20M4 6l16 12M20 6L4 18M12 2l-2 3M12 2l2 3M12 22l-2-3M12 22l2-3" /></svg>
);
export const IconPlay = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none" /></svg>
);
export const IconPause = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M7 4h3.4v16H7zM13.6 4H17v16h-3.4z" fill="currentColor" stroke="none" /></svg>
);
export const IconUndo = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M8 5 3.5 9.5 8 14M3.5 9.5H15a5.5 5.5 0 0 1 0 11h-4" /></svg>
);
export const IconRedo = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="m16 5 4.5 4.5L16 14M20.5 9.5H9a5.5 5.5 0 0 0 0 11h4" /></svg>
);
export const IconTarget = ({ size = 16 }: P) => (
  <svg {...base(size)}><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></svg>
);
export const IconGlobe = ({ size = 16 }: P) => (
  <svg {...base(size)}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3.5 3 14 0 18M12 3c-3 3.5-3 14 0 18" /></svg>
);
export const IconBox = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4" /><rect x="9" y="9" width="6" height="6" /></svg>
);
export const IconPanel = ({ size = 16 }: P) => (
  <svg {...base(size)}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M9 9v11" /></svg>
);
export const IconFlask = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M9 3h6M10 3v6l-5.5 9A2 2 0 0 0 6.2 21h11.6a2 2 0 0 0 1.7-3L14 9V3" /><path d="M7.5 15h9" /></svg>
);
export const IconTag = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M3 11V3h8l10 10-8 8z" /><circle cx="7.5" cy="7.5" r="1.4" /></svg>
);
export const IconRoute = ({ size = 16 }: P) => (
  <svg {...base(size)}><circle cx="5" cy="19" r="2.2" /><circle cx="19" cy="5" r="2.2" /><path d="M7 19h6a4 4 0 0 0 0-8H9a4 4 0 0 1 0-8h6" /></svg>
);
export const IconGrid = ({ size = 16 }: P) => (
  <svg {...base(size)}><circle cx="12" cy="12" r="2" /><path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l2.5 2.5M16.5 16.5 19 19M19 5l-2.5 2.5M7.5 16.5 5 19" /></svg>
);
export const IconVeil = ({ size = 16 }: P) => (
  <svg {...base(size)}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4" /></svg>
);
export const IconDownload = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M12 3v11M7.5 10.5 12 15l4.5-4.5M4 19h16" /></svg>
);
export const IconClose = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M5 5l14 14M19 5 5 19" /></svg>
);
export const IconClock = ({ size = 16 }: P) => (
  <svg {...base(size)}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2" /></svg>
);
export const IconUsers = ({ size = 16 }: P) => (
  <svg {...base(size)}><circle cx="9" cy="8" r="3.2" /><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 5.5a3.2 3.2 0 0 1 0 6M18 14.5c2 .8 3 2.6 3 5.5" /></svg>
);
export const IconCompare = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5M14 3h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5M12 1v22" /></svg>
);
export const IconMinus = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M5 12h14" /></svg>
);
export const IconPlus = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M12 5v14M5 12h14" /></svg>
);
export const IconLock = ({ size = 16 }: P) => (
  <svg {...base(size)}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
);
export const IconRoad = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M4 20 9 4M20 20 15 4M12 5v2.5M12 11v2.5M12 17v2.5" /></svg>
);
export const IconSave = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M5 3h11l3 3v15H5z" /><path d="M8 3v5h7V3M8 21v-7h8v7" /></svg>
);
export const IconHelp = ({ size = 16 }: P) => (
  <svg {...base(size)}><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 1 1 3.4 2.3c-.9.4-1.4 1-1.4 2.2M12 17h.01" /></svg>
);
export const IconLayers = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M12 3 3 8l9 5 9-5z" /><path d="m3 13 9 5 9-5M3 17.5l9 5 9-5" /></svg>
);
export const IconParcel = ({ size = 16 }: P) => (
  <svg {...base(size)}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M3 15h18M9 3v18M15 3v18" /></svg>
);