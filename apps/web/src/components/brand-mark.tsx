/** Marca do Deskmate: um balão de conversa com um sinal de "resolvido". */
export function BrandMark({ className = 'size-5', color = '#0F8F7E' }: { className?: string; color?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill={color}
        d="M6 2h12a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4h-5.2l-4.6 3.6A1 1 0 0 1 6.6 20.8V18H6a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4z"
      />
      <path
        d="M7.5 10.2l2.9 2.9 6-6"
        fill="none"
        stroke={color === '#FFFFFF' ? '#0B1F1C' : '#FFFFFF'}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
