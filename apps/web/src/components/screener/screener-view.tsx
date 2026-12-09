'use client';

import {
  SCREENER_DEFAULT_VIEW,
  serializeScreenerParams,
  type SavedScreen,
  type ScreenerQuery,
  type ScreenerResponse,
} from '@invertir/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState, useTransition } from 'react';
import { browserTimeZone } from '@/components/news/news-time';
import { ConfirmDialog, cx } from '@/components/ui';
import { DEFAULT_TIME_ZONE } from '@/lib/format';
import { describeSavedError } from '@/lib/screener/errors';
import { activeFilterCount } from '@/lib/screener/draft';
import { filtersKey, screenerHref } from '@/lib/screener/href';
import { useSavedScreens } from '@/lib/screener/use-saved-screens';
import { useIsClient } from '@/lib/use-is-client';
import { FilterPanel } from './filter-panel';
import { ResultsSummary } from './results-summary';
import { ResultsTable } from './results-table';
import { RenameScreenDialog, SaveScreenDialog } from './saved-dialogs';
import { SavedScreensList } from './saved-screens';
import { Shortcuts } from './shortcuts';
import { EmptyUniverse, LoadError, NoResults } from './states';
import { ViewTabs } from './view-tabs';

/** Cuánto dura el aviso de «Filtro guardado». */
const NOTICE_MS = 8000;

export interface ScreenerViewProps {
  /** La consulta que dice la URL, ya analizada con `parseScreenerParams`. */
  query: ScreenerQuery;
  /** Lo que el servidor consiguió para esa consulta; `null` si la API no respondió. */
  response: ScreenerResponse | null;
  /** Los filtros guardados que cargó el servidor; `null` si no pudo. */
  initialSaved: SavedScreen[] | null;
}

/**
 * La página del filtro de acciones en el navegador: atajos, panel de filtros (columna lateral desde
 * 1280 px; por debajo, un botón «Filtros» que lo abre y lo cierra), «Mis filtros», las vistas, el
 * resumen y la tabla con todos sus estados. El estado vive en la URL: cambiar un filtro, el orden o la
 * vista es navegar, y es el servidor quien vuelve a pedir los datos a la API.
 *
 * Los filtros guardados son independientes: si su API falla, el resto de la página funciona igual.
 */
export function ScreenerView({ query, response, initialSaved }: ScreenerViewProps) {
  const router = useRouter();
  const panelId = useId();
  const [pending, startTransition] = useTransition();
  const [panelOpen, setPanelOpen] = useState(false);
  const saved = useSavedScreens(initialSaved);

  const [saving, setSaving] = useState(false);
  const [renaming, setRenaming] = useState<SavedScreen | null>(null);
  const [deleting, setDeleting] = useState<SavedScreen | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  // La zona horaria solo se conoce en el navegador: hasta montarse, UTC (como el servidor).
  const isClient = useIsClient();
  const timeZone = isClient ? browserTimeZone() : DEFAULT_TIME_ZONE;

  function navigate(next: ScreenerQuery) {
    setPanelOpen(false);
    startTransition(() => router.push(screenerHref(next), { scroll: false }));
  }

  function retry() {
    startTransition(() => router.refresh());
  }

  const active = activeFilterCount(query);
  const view = query.view ?? SCREENER_DEFAULT_VIEW;
  const params = serializeScreenerParams(query);

  // Al cambiar la consulta (por «Aplicar» o por cualquier enlace: un atajo, una vista, un filtro
  // guardado) el panel se cierra para que se vea el resultado en el móvil.
  const [seenParams, setSeenParams] = useState(params);
  if (seenParams !== params) {
    setSeenParams(params);
    setPanelOpen(false);
  }

  let results;
  if (response === null) {
    results = <LoadError onRetry={retry} busy={pending} />;
  } else if (response.universe === 0) {
    results = <EmptyUniverse />;
  } else if (response.rows.length === 0) {
    results = <NoResults query={query} />;
  } else {
    results = <ResultsTable rows={response.rows} view={view} query={query} timeZone={timeZone} />;
  }

  return (
    <div className="space-y-5">
      <Shortcuts query={query} />

      <div className="grid gap-5 xl:grid-cols-[18rem_minmax(0,1fr)] xl:items-start">
        <aside aria-label="Filtros y filtros guardados" className="min-w-0">
          <button
            type="button"
            onClick={() => setPanelOpen((open) => !open)}
            aria-expanded={panelOpen}
            aria-controls={panelId}
            className="inline-flex h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-md border bg-surface px-4 text-sm font-medium hover:bg-surface-muted sm:w-auto sm:min-w-56 xl:hidden"
          >
            <span>
              Filtros
              {active > 0 && ` (${active} ${active === 1 ? 'activo' : 'activos'})`}
            </span>
            <span aria-hidden="true" className="text-[0.65rem]">
              {panelOpen ? '▲' : '▼'}
            </span>
          </button>
          <div
            id={panelId}
            className={cx('space-y-4', panelOpen ? 'mt-4 block xl:mt-0' : 'hidden xl:block')}
          >
            <FilterPanel
              key={filtersKey(query)}
              query={query}
              options={response?.options ?? null}
              onApply={navigate}
              pending={pending}
            />
            <SavedScreensList
              saved={saved}
              query={query}
              onRename={setRenaming}
              onDelete={setDeleting}
            />
          </div>
        </aside>

        <div className="min-w-0 space-y-3" aria-busy={pending}>
          <ViewTabs query={query} />
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            {response !== null && response.universe > 0 ? (
              <ResultsSummary response={response} timeZone={timeZone} />
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={() => setSaving(true)}
              className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-md border bg-surface px-3 text-sm font-medium hover:bg-surface-muted"
            >
              Guardar filtro
            </button>
          </div>
          <p role="status" className="text-sm text-positive empty:hidden">
            {notice}
          </p>
          <div className={cx(pending && 'opacity-60 transition-opacity')}>{results}</div>
        </div>
      </div>

      <SaveScreenDialog
        open={saving}
        onClose={() => setSaving(false)}
        items={saved.items}
        onSave={async (name) => {
          await saved.create(name, params);
          setSaving(false);
          setNotice(`Filtro «${name}» guardado.`);
        }}
      />
      <RenameScreenDialog
        screen={renaming}
        onClose={() => setRenaming(null)}
        items={saved.items}
        onRename={async (screen, name) => {
          if (name !== screen.name) await saved.rename(screen.id, name);
          setRenaming(null);
          setNotice(name === screen.name ? null : `Filtro renombrado a «${name}».`);
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={deleting ? `¿Borrar el filtro «${deleting.name}»?` : ''}
        description="Se borra de tu lista de filtros guardados."
        confirmLabel="Borrar filtro"
        onConfirm={async () => {
          if (!deleting) return;
          await saved.remove(deleting.id);
          setNotice(`Filtro «${deleting.name}» borrado.`);
          setDeleting(null);
        }}
        describeError={(failure) => describeSavedError(failure, 'delete')}
      >
        No se puede deshacer.
      </ConfirmDialog>
    </div>
  );
}
