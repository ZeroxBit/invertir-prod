import type { OverviewSection } from '@invertir/shared';
import { Section } from '@/components/ui';
import { SECTION_DESCRIPTIONS } from '@/lib/markets/sections';
import { IndexCard } from './index-card';

/** Franja de índices: 4 columnas en escritorio, 2 en tableta y en móvil. */
export function IndexStrip({ section }: { section: OverviewSection }) {
  return (
    <Section
      id={`mercado-${section.id}`}
      title={section.title}
      description={SECTION_DESCRIPTIONS[section.id]}
    >
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {section.items.map((item) => (
          <IndexCard key={item.instrument.symbol} item={item} />
        ))}
      </ul>
    </Section>
  );
}
