import { TECHNICAL_MAX_CANDLES } from '@invertir/shared';

/** Reglas de cada oscilador, en lenguaje llano (las del plan, fase 3). */
const OSCILLATOR_RULES = [
  ['RSI(14)', 'Compra si está por debajo de 30 y sube; venta si está por encima de 70 y baja.'],
  [
    'Estocástico(14,3,3) y StochRSI(14,14,3,3)',
    'Compra si %K está por debajo de 20 y cruza por encima de %D; venta si está por encima de 80 y cruza por debajo.',
  ],
  ['MACD(12,26,9)', 'Compra si el MACD está por encima de su señal; venta si está por debajo.'],
  [
    'ADX(14)',
    'Solo da señal si la tendencia es fuerte (ADX por encima de 20): compra si +DI supera a −DI; venta al revés.',
  ],
  ['Williams %R(14)', 'Compra por debajo de −80 si sube; venta por encima de −20 si baja.'],
  ['CCI(14)', 'Compra por debajo de −100 si sube; venta por encima de 100 si baja.'],
  ['ROC(10)', 'Compra si es positivo y sube; venta si es negativo y baja.'],
  ['Ultimate Oscillator', 'Compra por encima de 70; venta por debajo de 30.'],
  [
    'Bull/Bear Power(13)',
    'Compra si la suma de fuerza alcista y bajista es positiva y sube; venta si es negativa y baja.',
  ],
  [
    'ATR(14)',
    'Mide la volatilidad y no da señal: solo indica si es alta (supera su media de 50 sesiones) o baja.',
  ],
] as const;

/**
 * Explicación plegable de cómo se calcula el análisis técnico, en lenguaje llano. Resume las
 * reglas de la fase 3 del plan; si cambian allí (y en la API), hay que cambiarlas aquí.
 */
export function HowItWorks() {
  return (
    <details className="group rounded-lg border bg-surface text-sm">
      <summary className="cursor-pointer rounded-lg px-4 py-3 font-medium select-none hover:bg-surface-muted/60">
        ¿Cómo se calcula?
      </summary>
      <div className="space-y-4 border-t px-4 py-4 leading-relaxed text-muted-foreground">
        <p>
          Cada indicador da una señal (compra, venta o neutral) y el resumen cuenta cuántos hay de
          cada tipo. Se usan hasta {TECHNICAL_MAX_CANDLES} velas de la temporalidad elegida,
          incluida la vela en curso. Los indicadores que no tienen velas suficientes aparecen como
          «Sin datos» y no cuentan.
        </p>

        <div>
          <h4 className="font-semibold text-foreground">Medias móviles</h4>
          <p className="mt-1">
            Se compara el precio con la media simple (SMA) y la exponencial (EMA) de 5, 10, 20, 50,
            100 y 200 periodos: por encima de la media es compra; por debajo, venta.
          </p>
        </div>

        <div>
          <h4 className="font-semibold text-foreground">Osciladores</h4>
          <p className="mt-1">«Sube» o «baja» compara el último valor con el anterior.</p>
          <dl className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-[max-content_1fr]">
            {OSCILLATOR_RULES.map(([name, rule]) => (
              <div key={name} className="contents">
                <dt className="font-medium text-foreground">{name}</dt>
                <dd>{rule}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div>
          <h4 className="font-semibold text-foreground">Resumen</h4>
          <p className="mt-1">
            La puntuación es (compras − ventas) ÷ señales válidas, de −1 a 1. Con 0.5 o más la señal
            es compra fuerte; con 0.1 o más, compra; entre −0.1 y 0.1, neutral; con −0.1 o menos,
            venta; y con −0.5 o menos, venta fuerte. Se calcula por separado para las medias
            móviles, para los osciladores y para todos juntos.
          </p>
        </div>

        <div>
          <h4 className="font-semibold text-foreground">Puntos pivote</h4>
          <p className="mt-1">
            Se calculan con la última vela cerrada de la temporalidad (la penúltima, porque la
            última sigue en curso), con los métodos clásico, Fibonacci, Camarilla, Woodie y DeMark.
          </p>
        </div>
      </div>
    </details>
  );
}
