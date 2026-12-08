import type { CompanyProfile } from '@invertir/shared';
import type { ReactNode } from 'react';
import { Badge, Card } from '@/components/ui';
import { formatNumber, formatSessionDate } from '@/lib/format';
import { fiscalYearEndText, formatCompactAmount, safeWebUrl, secFilingsUrl } from './lib/format';

const EXTERNAL = { target: '_blank', rel: 'noopener noreferrer' } as const;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-baseline sm:gap-6">
      <dt className="shrink-0 text-sm text-muted-foreground sm:w-56">{label}</dt>
      <dd className="min-w-0 text-sm font-medium break-words">{children}</dd>
    </div>
  );
}

/** Perfil de la empresa. Solo salen los datos que la fuente trae. */
export function ProfileCard({ profile }: { profile: CompanyProfile }) {
  const website = safeWebUrl(profile.website);
  const fiscalYearEnd = fiscalYearEndText(profile.fiscalYearEnd);
  const activity = profile.sicDescription
    ? `${profile.sicDescription}${profile.sicCode ? ` (SIC ${profile.sicCode})` : ''}`
    : profile.sicCode
      ? `SIC ${profile.sicCode}`
      : null;

  return (
    <Card as="section" aria-label="Perfil de la empresa">
      <dl className="divide-y">
        <Row label="Nombre legal">
          <span>{profile.legalName}</span>
          {profile.isFinancial === true && (
            <Badge variant="info" className="ml-2 align-middle">
              Entidad financiera
            </Badge>
          )}
        </Row>
        {activity && <Row label="Actividad (SIC)">{activity}</Row>}
        {profile.industry && <Row label="Industria">{profile.industry}</Row>}
        {fiscalYearEnd && <Row label="Cierre del año fiscal">{fiscalYearEnd}</Row>}
        {profile.stateOfIncorporation && (
          <Row label="Estado de incorporación">{profile.stateOfIncorporation}</Row>
        )}
        {profile.ipoDate && (
          <Row label="Salida a bolsa">
            <time dateTime={profile.ipoDate}>{formatSessionDate(profile.ipoDate)}</time>
          </Row>
        )}
        {typeof profile.marketCap === 'number' && (
          <Row label="Capitalización de mercado">
            <span className="tabular">{formatCompactAmount(profile.marketCap)} USD</span>
          </Row>
        )}
        {typeof profile.sharesOutstanding === 'number' && (
          <Row label="Acciones en circulación">
            <span className="tabular">{formatCompactAmount(profile.sharesOutstanding)}</span>
          </Row>
        )}
        {typeof profile.beta === 'number' && (
          <Row label="Beta">
            <span className="tabular">{formatNumber(profile.beta, { decimals: 2 })}</span>
          </Row>
        )}
        {website && (
          <Row label="Sitio web">
            <a href={website.href} {...EXTERNAL} className="text-accent hover:underline">
              {website.hostname.replace(/^www\./, '')}
            </a>
          </Row>
        )}
        <Row label="Informes en la SEC">
          <a
            href={secFilingsUrl(profile.cik)}
            {...EXTERNAL}
            className="text-accent hover:underline"
          >
            Ver los informes de {profile.legalName} en la SEC (EDGAR)
          </a>
          <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
            CIK {profile.cik}
          </span>
        </Row>
      </dl>
    </Card>
  );
}
