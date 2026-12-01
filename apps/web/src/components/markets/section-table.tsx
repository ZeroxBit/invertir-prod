import type { OverviewSection } from '@invertir/shared';
import { Card, Section, TBody, THead, Table, Th, Tr } from '@/components/ui';
import { SECTION_DESCRIPTIONS, showsVolume } from '@/lib/markets/sections';
import { FROM_TABLET } from './columns';
import { QuoteRow } from './quote-row';

/**
 * Tabla de una sección de la portada (acciones, ETF, divisas…): símbolo y nombre, precio, cambio,
 * porcentaje, sparkline y volumen. En el móvil se ocultan el sparkline y el volumen.
 */
export function SectionTable({ section }: { section: OverviewSection }) {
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
              <QuoteRow key={item.instrument.symbol} item={item} sectionId={section.id} />
            ))}
          </TBody>
        </Table>
      </Card>
    </Section>
  );
}
