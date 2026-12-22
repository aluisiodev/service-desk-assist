/**
 * Marca do app: um balão de conversa com um "certo" (problema de TI resolvido numa conversa).
 * O "certo" é um furo no desenho (evenodd), então funciona em qualquer cor de fundo.
 */
export function BrandMark({ className = 'size-5', color = '#037AF6' }: { className?: string; color?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill={color}
        fillRule="evenodd"
        d="M6 2h12a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4h-5.6l-4.7 3.7A1 1 0 0 1 6 20.9V18a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4Zm10.9 5.7a1.2 1.2 0 0 0-1.7-1.7l-4.7 4.7-1.7-1.7a1.2 1.2 0 0 0-1.7 1.7l2.55 2.55a1.2 1.2 0 0 0 1.7 0L16.9 7.7Z"
      />
    </svg>
  );
}
