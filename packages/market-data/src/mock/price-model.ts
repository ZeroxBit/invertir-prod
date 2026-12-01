import { MOCK_ANCHOR_ISO, type MockInstrumentSpec } from './catalog';

/**
 * Generador de precios sintéticos y DETERMINISTAS del mock.
 *
 * El precio de cierre de cada barra de 1 minuto es una función pura de (símbolo, minuto), sin
 * `Math.random` ni estado, y por eso cuesta O(1) por vela, no hace falta simular desde el
 * principio y devuelve siempre lo mismo:
 *
 *   ln(precio) = ln(base) + Σ amplitud·volatilidad·sen(2π·(t − t0)/periodo + fase) − (valor en t0)
 *                + ruido(símbolo, minuto)
 *
 * - Nueve senoidales con periodos de 17 minutos a 1 año dan la tendencia, los ciclos de varios
 *   días y el movimiento intradía. Las fases y una escala de ±15 % de los periodos salen de un
 *   hash del símbolo, así que cada instrumento tiene su propia trayectoria.
 * - Se resta el valor de la suma en `t0` ({@link MOCK_ANCHOR_ISO}) para que en ese instante el
 *   precio sea el precio base.
 * - El ruido por minuto es una variable triangular de un hash de (semilla del símbolo, minuto).
 * - La apertura de una barra es el cierre de la anterior (también al cruzar la noche o el fin de
 *   semana, donde aparecen huecos de forma natural) y las mechas salen de otros dos hashes.
 */

/** Precios y volumen de una barra o de un conjunto de barras. */
export interface Ohlcv {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const TWO_PI = 2 * Math.PI;
const ANCHOR_MINUTE = Date.parse(MOCK_ANCHOR_ISO) / 60_000;

/** Senoidales: periodo en minutos y amplitud logarítmica con volatilidad 1. */
const WAVES: ReadonlyArray<{ period: number; amplitude: number }> = [
  { period: 525_600, amplitude: 0.09 }, // 1 año
  { period: 131_040, amplitude: 0.05 }, // 91 días
  { period: 33_120, amplitude: 0.025 }, // 23 días
  { period: 9_072, amplitude: 0.012 }, // 6,3 días
  { period: 2_448, amplitude: 0.0045 }, // 1,7 días
  { period: 438, amplitude: 0.0035 }, // 7,3 horas
  { period: 126, amplitude: 0.0025 }, // 2,1 horas
  { period: 53, amplitude: 0.0015 }, // 53 minutos
  { period: 17, amplitude: 0.0007 }, // 17 minutos
];

/** Desviación máxima del ruido por minuto (en logaritmo) con volatilidad 1. */
const NOISE_AMPLITUDE = 0.0006;
/** Longitud máxima de las mechas respecto al precio, con volatilidad 1. */
const WICK_AMPLITUDE = 0.0008;

/** Minutos de la sesión regular de acciones y ETF (9:30 a 16:00). */
const EQUITY_SESSION_MINUTES = 390;

/** Perfil intradía del volumen (en "U": alto en la apertura y el cierre), con media 1. */
const VOLUME_SHAPE: Float64Array = (() => {
  const shape = new Float64Array(EQUITY_SESSION_MINUTES);
  let sum = 0;
  for (let i = 0; i < EQUITY_SESSION_MINUTES; i++) {
    const value =
      1 + 2.2 * Math.exp(-i / 20) + 1.6 * Math.exp(-(EQUITY_SESSION_MINUTES - 1 - i) / 20);
    shape[i] = value;
    sum += value;
  }
  const mean = sum / EQUITY_SESSION_MINUTES;
  for (let i = 0; i < EQUITY_SESSION_MINUTES; i++) shape[i] = (shape[i] as number) / mean;
  return shape;
})();

// Sales de los hashes: cada flujo de números pseudoaleatorios es independiente de los demás.
const SALT_NOISE_A = 0x1a2b3c4d;
const SALT_NOISE_B = 0x5e6f7081;
const SALT_WICK_UP = 0x92a3b4c5;
const SALT_WICK_DOWN = 0xd6e7f809;
const SALT_VOLUME = 0x13572468;

/** Hash FNV-1a de 32 bits de un texto. */
function hashString(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  }
  return hash >>> 0;
}

/** Mezcla dos enteros de 32 bits (finalizador de MurmurHash3): salida uniforme en [0, 2^32). */
function mix(a: number, b: number): number {
  let h = (a ^ Math.imul(b | 0, 0x9e3779b1)) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Número pseudoaleatorio uniforme en [0, 1) a partir de (semilla, índice). */
function unit(seed: number, index: number): number {
  return mix(seed, index) / 4_294_967_296;
}

/** Redondea a `decimals` decimales. */
export function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Modelo de precios de un instrumento. Es inmutable y barato de crear: se puede conservar y
 * compartir.
 */
export class PriceModel {
  private readonly seed: number;
  private readonly tick: number;
  private readonly omega: Float64Array;
  private readonly phase: Float64Array;
  private readonly amplitude: Float64Array;
  private readonly anchorValue: number;
  private readonly logBase: number;

  constructor(private readonly spec: MockInstrumentSpec) {
    this.seed = hashString(spec.symbol);
    this.tick = 10 ** -spec.decimals;
    this.logBase = Math.log(spec.basePrice);
    this.omega = new Float64Array(WAVES.length);
    this.phase = new Float64Array(WAVES.length);
    this.amplitude = new Float64Array(WAVES.length);
    let anchorValue = 0;
    WAVES.forEach((wave, k) => {
      const periodScale = 0.85 + 0.3 * unit(this.seed, 1000 + k);
      this.omega[k] = TWO_PI / (wave.period * periodScale);
      this.phase[k] = TWO_PI * unit(this.seed, 2000 + k);
      this.amplitude[k] = wave.amplitude * spec.volatility;
      anchorValue += (this.amplitude[k] as number) * Math.sin(this.phase[k] as number);
    });
    this.anchorValue = anchorValue;
  }

  /**
   * Precio de cierre de la barra de 1 minuto con índice `minute` (minutos desde
   * 1970-01-01T00:00Z). Está definido para cualquier minuto, también fuera de sesión: así la
   * apertura de la primera barra del día es el precio "de la víspera".
   */
  closeAt(minute: number): number {
    const t = minute - ANCHOR_MINUTE;
    let wave = 0;
    for (let k = 0; k < this.omega.length; k++) {
      wave +=
        (this.amplitude[k] as number) *
        Math.sin((this.omega[k] as number) * t + (this.phase[k] as number));
    }
    const noise =
      unit(this.seed ^ SALT_NOISE_A, minute) + unit(this.seed ^ SALT_NOISE_B, minute) - 1;
    const logPrice =
      this.logBase + wave - this.anchorValue + noise * NOISE_AMPLITUDE * this.spec.volatility;
    return Math.max(this.tick, roundTo(Math.exp(logPrice), this.spec.decimals));
  }

  /**
   * Agrega las barras de 1 minuto `[fromMinute, toMinute)` en una sola vela: apertura de la
   * primera, máximo de los máximos, mínimo de los mínimos, cierre de la última y volumen total.
   * Con una sola barra es la vela de 1 minuto. Requiere `toMinute > fromMinute`.
   *
   * @param sessionStartMinute Minuto en que empieza la sesión (para el perfil del volumen).
   * @param sessionMinutes Duración de la sesión en minutos (390 en acciones y ETF de EE.UU.).
   */
  aggregate(
    fromMinute: number,
    toMinute: number,
    sessionStartMinute: number,
    sessionMinutes: number = EQUITY_SESSION_MINUTES,
  ): Ohlcv {
    let previous = this.closeAt(fromMinute - 1);
    const open = previous;
    let high = -Infinity;
    let low = Infinity;
    let volume = 0;
    for (let minute = fromMinute; minute < toMinute; minute++) {
      const close = this.closeAt(minute);
      const top = Math.max(previous, close);
      const bottom = Math.min(previous, close);
      const wickScale = WICK_AMPLITUDE * this.spec.volatility;
      const barHigh = roundTo(
        top * (1 + wickScale * unit(this.seed ^ SALT_WICK_UP, minute)),
        this.spec.decimals,
      );
      const barLow = roundTo(
        bottom * (1 - wickScale * unit(this.seed ^ SALT_WICK_DOWN, minute)),
        this.spec.decimals,
      );
      high = Math.max(high, barHigh, top);
      low = Math.min(low, Math.max(barLow, this.tick), bottom);
      volume += this.volumeAt(minute, sessionStartMinute, sessionMinutes);
      previous = close;
    }
    return { open, high, low, close: previous, volume };
  }

  /** Volumen de la barra: entero > 0 en acciones y ETF y 0 en divisas y cripto (como Twelve Data). */
  private volumeAt(minute: number, sessionStartMinute: number, sessionMinutes: number): number {
    const average = this.spec.avgDailyVolume;
    if (average <= 0) return 0;
    // El perfil intradía tiene 390 puntos: en sesiones de otra duración se reescala.
    const position = Math.floor(
      ((minute - sessionStartMinute) * EQUITY_SESSION_MINUTES) / sessionMinutes,
    );
    const index = Math.min(Math.max(position, 0), EQUITY_SESSION_MINUTES - 1);
    const jitter = 0.5 + unit(this.seed ^ SALT_VOLUME, minute);
    return Math.max(
      1,
      Math.round((average / sessionMinutes) * (VOLUME_SHAPE[index] as number) * jitter),
    );
  }
}
