import type { SVGProps } from 'react';

export interface StarIconProps extends SVGProps<SVGSVGElement> {
  /** Estrella rellena (favorito) o solo el contorno. */
  filled?: boolean;
}

/** Estrella de favoritos. Decorativa (`aria-hidden`): el significado lo da el texto del botón. */
export function StarIcon({ filled = false, ...props }: StarIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <path d="M12 2.5l2.93 5.94 6.57.95-4.75 4.63 1.12 6.54L12 17.5l-5.87 3.06 1.12-6.54L2.5 9.39l6.57-.95L12 2.5z" />
    </svg>
  );
}
