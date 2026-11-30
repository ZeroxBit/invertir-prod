'use client';

import { useTheme } from 'next-themes';
import { useSyncExternalStore } from 'react';
import { MonitorIcon, MoonIcon, SunIcon } from './icons';

const OPTIONS = [
  { value: 'light', label: 'Tema claro', Icon: SunIcon },
  { value: 'dark', label: 'Tema oscuro', Icon: MoonIcon },
  { value: 'system', label: 'Tema del sistema', Icon: MonitorIcon },
] as const;

const subscribe = () => () => {};

/** `false` en el servidor y durante la hidratación; `true` ya en el navegador. */
function useIsClient() {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  // El tema elegido solo se conoce en el navegador: hasta entonces no marcamos ninguna opción
  // para que el HTML del servidor coincida con el de la hidratación.
  const isClient = useIsClient();

  return (
    <div
      role="group"
      aria-label="Tema de color"
      className="inline-flex items-center gap-0.5 rounded-lg border bg-surface-muted p-0.5"
    >
      {OPTIONS.map(({ value, label, Icon }) => {
        const selected = isClient && theme === value;
        return (
          <button
            key={value}
            type="button"
            aria-label={label}
            aria-pressed={isClient ? selected : undefined}
            title={label}
            onClick={() => setTheme(value)}
            className={`inline-flex size-7 cursor-pointer items-center justify-center rounded-md transition-colors ${
              selected
                ? 'bg-surface text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Icon width={16} height={16} />
          </button>
        );
      })}
    </div>
  );
}
