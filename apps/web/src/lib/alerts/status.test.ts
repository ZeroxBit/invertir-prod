import { describe, expect, it } from 'vitest';
import { makeAlert, makeNotification } from './test-utils';
import {
  alertState,
  describeCheckInterval,
  formatObserved,
  notificationDetail,
  notificationMessage,
  notificationTitle,
  stateExplanation,
  waitingExplanation,
} from './status';

/** El formato de moneda de es-MX separa «USD» y la cifra con un espacio duro: se iguala para comparar. */
const plain = (text: string): string => text.replace(/\u00a0/g, ' ');

describe('alertState', () => {
  it('distingue activa, en espera, pausada y disparada', () => {
    expect(alertState({ status: 'active', armed: true })).toBe('active');
    expect(alertState({ status: 'active', armed: false })).toBe('waiting');
    expect(alertState({ status: 'paused', armed: true })).toBe('paused');
    expect(alertState({ status: 'paused', armed: false })).toBe('paused');
    expect(alertState({ status: 'triggered', armed: true })).toBe('triggered');
  });
});

describe('explicaciones', () => {
  it('"en espera" explica que avisará al dejar de cumplirse y volver a cruzar', () => {
    expect(waitingExplanation('price')).toContain('deje de cumplirse y vuelva a cruzar');
    expect(waitingExplanation('price')).not.toContain('siguiente sesión');
  });

  it('el cambio % añade que se rearma en la siguiente sesión', () => {
    expect(waitingExplanation('change_percent')).toContain('siguiente sesión');
    expect(waitingExplanation('price', 'preview')).toBe(
      'La condición ya se cumple ahora: avisará cuando deje de cumplirse y vuelva a cruzar.',
    );
  });

  it('cada estado tiene su texto; la activa no necesita explicación', () => {
    expect(stateExplanation(makeAlert(1))).toBeNull();
    expect(stateExplanation(makeAlert(1, { armed: false }))).toContain('ya se cumplía');
    expect(stateExplanation(makeAlert(1, { status: 'paused' }))).toContain('reactives');
    expect(stateExplanation(makeAlert(1, { status: 'triggered' }))).toContain('Reactívala');
  });
});

describe('describeCheckInterval', () => {
  it.each([
    [null, 'con cada cotización nueva'],
    [0, 'con cada cotización nueva'],
    [30, 'con cada cotización nueva, aproximadamente cada 30 segundos'],
    [120, 'con cada cotización nueva, aproximadamente cada 2 minutos'],
    [900, 'con cada cotización nueva, aproximadamente cada 15 minutos'],
    [3600, 'con cada cotización nueva, aproximadamente cada hora'],
    [7200, 'con cada cotización nueva, aproximadamente cada 2 horas'],
  ])('%s s → %s', (seconds, text) => {
    expect(describeCheckInterval(seconds)).toBe(text);
  });
});

describe('formatObserved', () => {
  const aapl = { symbol: 'AAPL', currency: 'USD' };

  it('formatea según el tipo de alerta', () => {
    expect(plain(formatObserved('price', 190.5, aapl))).toBe('USD 190.50');
    expect(plain(formatObserved('sma', 190.5, aapl))).toBe('USD 190.50');
    expect(formatObserved('change_percent', 3.2, aapl)).toBe('+3.20%');
    expect(formatObserved('rsi', 28.44, aapl)).toBe('28.4');
  });

  it('sin valor devuelve la raya', () => {
    expect(formatObserved('price', null, aapl)).toBe('—');
  });
});

describe('textos de un aviso', () => {
  it('el título dice el símbolo y qué se cumplió', () => {
    expect(notificationTitle(makeNotification(1))).toBe('AAPL: Precio por encima de 200 USD');
  });

  it('el detalle dice a qué precio', () => {
    expect(plain(notificationDetail(makeNotification(1)))).toBe('precio USD 200.50');
  });

  it('un aviso simulado dice siempre "precio simulado"', () => {
    const detail = plain(notificationDetail(makeNotification(1, { simulated: true })));
    expect(detail).toBe('precio USD 200.50 (precio simulado)');
    expect(notificationMessage(makeNotification(1, { simulated: true }))).toContain(
      'precio simulado',
    );
  });

  it('el RSI y el cambio % añaden su valor y la media su referencia', () => {
    const rsi = makeNotification(1);
    rsi.data = {
      ...rsi.data,
      condition: { kind: 'rsi', direction: 'below', threshold: '30' },
      value: 28.44,
      price: 120.3,
    };
    expect(plain(notificationDetail(rsi))).toBe('RSI 28.4 · precio USD 120.30');

    const change = makeNotification(2);
    change.data = {
      ...change.data,
      condition: { kind: 'change_percent', direction: 'below', threshold: '-3' },
      value: -3.4,
    };
    expect(plain(notificationDetail(change))).toBe('Cambio del día -3.40% · precio USD 200.50');

    const sma = makeNotification(3);
    sma.data = {
      ...sma.data,
      condition: { kind: 'sma', direction: 'above', period: 50 },
      reference: 199.2,
    };
    expect(plain(notificationDetail(sma))).toBe('precio USD 200.50 · media USD 199.20');
  });

  it('una divisa no lleva símbolo de moneda', () => {
    const forex = makeNotification(4);
    forex.data = {
      ...forex.data,
      symbol: 'EUR/USD',
      name: 'Euro / Dólar',
      price: 1.0842,
      value: 1.0842,
      condition: { kind: 'price', direction: 'above', threshold: '1.08' },
    };
    expect(notificationDetail(forex)).toBe('precio 1.08420');
  });
});
