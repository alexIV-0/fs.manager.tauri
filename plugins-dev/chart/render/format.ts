// Подписи чисел и времени — общий модуль `kit/text/format.ts` (add-scene-widgets 2.1, design Д12): тот же код у
// графика, «Сцены» (плашки, подстановки) и будущих слоёв. Здесь только переэкспорт: импорты графика не менялись.
// Без toLocaleString и Intl: у браузера сайта и у окна программы разные локали и пояса, а кадр должен совпадать.

export { dateText, decimalsOf, formatChange, formatNumber, monthText, partsOf, significantDecimals, timeText, yearText, type Lang } from '../../../kit/text/format';
