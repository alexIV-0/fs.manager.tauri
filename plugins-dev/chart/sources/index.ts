// Реестр источников (design Р5). Новый источник — модуль рядом и строка здесь; хозяин увидит его
// в `sources` после обновления плагина через каталог.

import { binance } from './binance';
import { bybit } from './bybit';
import { coinbase } from './coinbase';
import { moex } from './moex';
import { okx } from './okx';
import type { ChartSource } from './types';

export const SOURCES: readonly ChartSource[] = [binance, coinbase, bybit, okx, moex];

export function sourceById(id: unknown): ChartSource | undefined {
	return SOURCES.find((s) => s.id === id);
}
