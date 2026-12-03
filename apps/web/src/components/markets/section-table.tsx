import { isFavoritable, type OverviewSection } from '@invertir/shared';
import { Card, Section, TBody, THead, Table, Th, Tr } from '@/components/ui';
import { SECTION_DESCRIPTIONS, showsVolume } from '@/lib/markets/sections';
import { FROM_TABLET } from './columns';
import { QuoteRow } from './quote-row';

/**
 * Tabla de una sección de la portada (acciones, ETF, divisas…): símbolo y nombre, precio, cambio,
 * porcentaje, sparkline y volumen. En el móvil se ocultan el sparkline y el volumen.
 *
 * Lleva una columna estrecha a la izquierda con la estrella de favoritos si la sección tiene
 * acciones o ETF (no en divisas ni criptomonedas).
 */
export function SectionTable({ section }: { section: OverviewSection }) {
  const favoriteColumn = section.items.some((item) => isFavoritable(item.instrument.type));

  return (
    <Section
      id={`mercado-${section.id}`}
      title={section.title}
      description={SECTION_DESCRIPTIONS[section.id]}
    >
      <Card padding="none">
        <Table caption={section.title} dense>
          <THead>
            <Tr>
              {favoriteColumn && (
                <Th className="w-10">
                  <span className="sr-only">Favorito</span>
                </Th>
              )}
              <Th>Símbolo</Th>
              <Th numeric>Precio</Th>
              <Th numeric>Cambio</Th>
              <Th numeric>Cambio %</Th>
              <Th numeric className={FROM_TABLET}>
                30 sesiones
              </Th>
              {showsVolume(section.id) && (
                <Th numeric className={FROM_TABLET}>
                  Volumen
                </Th>
              )}
            </Tr>
          </THead>
          <TBody>
            {section.items.map((item) => (
              <QuoteRow
                key={item.instrument.symbol}
                item={item}
                sectionId={section.id}
                favoriteColumn={favoriteColumn}
              />
            ))}
          </TBody>
        </Table>
      </Card>
    </Section>
  );
}
