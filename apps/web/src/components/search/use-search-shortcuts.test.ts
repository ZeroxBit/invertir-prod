// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { isEditableTarget, shortcutOf } from './use-search-shortcuts';

function keyEvent(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  return new KeyboardEvent('keydown', { key, ...init });
}

describe('shortcutOf', () => {
  it('reconoce "/" sin modificadores', () => {
    expect(shortcutOf(keyEvent('/'))).toBe('slash');
    expect(shortcutOf(keyEvent('/', { shiftKey: true }))).toBe('slash');
  });

  it('ignora "/" con Ctrl, Cmd o Alt', () => {
    expect(shortcutOf(keyEvent('/', { ctrlKey: true }))).toBeNull();
    expect(shortcutOf(keyEvent('/', { metaKey: true }))).toBeNull();
    expect(shortcutOf(keyEvent('/', { altKey: true }))).toBeNull();
  });

  it('reconoce Ctrl+K y Cmd+K (mayúscula o minúscula)', () => {
    expect(shortcutOf(keyEvent('k', { ctrlKey: true }))).toBe('mod-k');
    expect(shortcutOf(keyEvent('K', { ctrlKey: true }))).toBe('mod-k');
    expect(shortcutOf(keyEvent('k', { metaKey: true }))).toBe('mod-k');
  });

  it('ignora K sola o combinada con Shift o Alt', () => {
    expect(shortcutOf(keyEvent('k'))).toBeNull();
    expect(shortcutOf(keyEvent('k', { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(shortcutOf(keyEvent('k', { ctrlKey: true, altKey: true }))).toBeNull();
  });

  it('ignora otras teclas', () => {
    expect(shortcutOf(keyEvent('a'))).toBeNull();
    expect(shortcutOf(keyEvent('Escape'))).toBeNull();
  });
});

describe('isEditableTarget', () => {
  it('es verdadero en campos donde se escribe texto', () => {
    const text = document.createElement('input');
    const search = document.createElement('input');
    search.type = 'search';
    expect(isEditableTarget(text)).toBe(true);
    expect(isEditableTarget(search)).toBe(true);
    expect(isEditableTarget(document.createElement('textarea'))).toBe(true);
    expect(isEditableTarget(document.createElement('select'))).toBe(true);
  });

  it('es verdadero en elementos contenteditable y dentro de ellos', () => {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    const inner = document.createElement('span');
    editor.append(inner);
    expect(isEditableTarget(editor)).toBe(true);
    expect(isEditableTarget(inner)).toBe(true);
  });

  it('es falso en inputs que no son de texto y en el resto de elementos', () => {
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    const notEditable = document.createElement('div');
    notEditable.setAttribute('contenteditable', 'false');
    expect(isEditableTarget(checkbox)).toBe(false);
    expect(isEditableTarget(document.createElement('button'))).toBe(false);
    expect(isEditableTarget(notEditable)).toBe(false);
    expect(isEditableTarget(document.body)).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });
});
