import type { ElementType, HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';

const PADDING = {
  none: '',
  sm: 'p-3',
  md: 'p-4',
} as const;

export interface CardProps extends HTMLAttributes<HTMLElement> {
  /** Etiqueta HTML (`div` por defecto; usa `article` o `li` si el contenido lo es). */
  as?: ElementType;
  /** Relleno interior: `md` (por defecto), `sm` o `none` (para tablas que llegan al borde). */
  padding?: keyof typeof PADDING;
}

/** Superficie con borde y esquinas redondeadas, el contenedor básico de la interfaz. */
export function Card({ as: Tag = 'div', padding = 'md', className, ...props }: CardProps) {
  return (
    <Tag className={cx('rounded-lg border bg-surface', PADDING[padding], className)} {...props} />
  );
}

export interface SectionProps {
  /** Título de la sección. */
  title: ReactNode;
  /** Texto de apoyo bajo el título. */
  description?: ReactNode;
  /** Acción a la derecha del título (un enlace "Ver todo", un selector…). */
  action?: ReactNode;
  /** Nivel del encabezado: `h2` (por defecto) o `h3` dentro de otra sección. */
  headingLevel?: 'h2' | 'h3';
  /** Id para enlazar a la sección (`#id`); también etiqueta la región. */
  id?: string;
  className?: string;
  children: ReactNode;
}

/** Bloque de página con título y, opcionalmente, una acción a la derecha. */
export function Section({
  title,
  description,
  action,
  headingLevel: Heading = 'h2',
  id,
  className,
  children,
}: SectionProps) {
  const headingId = id ? `${id}-titulo` : undefined;
  return (
    <section id={id} aria-labelledby={headingId} className={cx('space-y-3', className)}>
      <header className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <Heading id={headingId} className="text-lg font-semibold tracking-tight">
            {title}
          </Heading>
          {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
        </div>
        {action && <div className="shrink-0 text-sm">{action}</div>}
      </header>
      {children}
    </section>
  );
}
