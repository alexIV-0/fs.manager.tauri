import { assertFinite } from '../utils/assertFinite';
import { clearRenderQueue } from '../utils/aep/clearRenderQueue';
import { setStyledTextInLayer } from '../utils/aep/setStyledTextInLayer';
import { setTitlesByTimings } from '../utils/aep/setTitlesByTimings';
import { closeProject } from '../utils/aep/closeProject';
import { findItemInProjectWinByComment } from '../utils/aep/findItemInProjectWinByComment';
import { findLayerInCompByComment } from '../utils/aep/findLayerInCompByComment';
import { importFile } from '../utils/aep/importFile';
import { manyImportFile } from '../utils/aep/manyImportFile';
import { panLayerInComp } from '../utils/aep/panLayerInComp';
import { saveProject } from '../utils/aep/saveProject';
import { scaleCurLayer } from '../utils/aep/scaleCurLayer';
import { osSep } from '../utils/fs/osSep';
import { readJsonFile } from '../utils/fs/readJsonFile';
import { pathBasename } from '../utils/fs/path/pathBasename';
import { pathDirname } from '../utils/fs/path/pathDirname';
import { pathExtname } from '../utils/fs/path/pathExtname';
import { pathJoin } from '../utils/fs/path/pathJoin';
import { getDurationInSeconds } from '../utils/randomGen/getDurationInSeconds';
import { buildCutPoints } from '../utils/time/buildCutPoints';
import { normalizeCueTimings } from '../utils/time/normalizeCueTimings';
import { getRandomInt } from '../utils/randomGen/getRandomInt';

export function autoNews() {
	var inObj: any = {}; // ← плагин заменит на реальные аргументы
	closeProject();

	var _S = osSep();
	var projPath = inObj.aeInput.project[0];
	var proj = importFile(projPath, 'PROJECT');

	var findComp = findItemInProjectWinByComment(['main', 'screen', 'title', 'newsText']);

	var mainComp = findComp.main[0];
	var screenComp = findComp.screen[0];
	var titleComp = findComp.title[0];
	var newsTextComp = findComp.newsText[0];

	var video = importFile(inObj.aeInput.video[0], 'FOOTAGE');
	if (!(video instanceof FootageItem)) {
		return false;
	}
	var firstPic = importFile(inObj.aeInput.firstPic[0], 'FOOTAGE');

	var newsPic = manyImportFile(inObj.aeInput.pic);

	var laysInMain = findLayerInCompByComment(mainComp, ['flash', 'music', 'finCut', 'title', 'newsText']);

	// Всё время в скрипте считается от этих двух величин. NaN в любой из них не уронит
	// скрипт, а повесит AE на модалке «Please use only digits» — и пайплайн замрёт
	// молча. Поэтому проверяем здесь, а не выясняем потом по зависшему AE.
	assertFinite(mainComp.frameRate, 'mainComp.frameRate (композиция с комментарием "main")');
	assertFinite(video.duration, 'video.duration');

	var firstCut = assertFinite(getDurationInSeconds([1, 3], mainComp.frameRate), 'firstCut');
	var lastCut = assertFinite(getDurationInSeconds([video.duration - 3, video.duration - 1], mainComp.frameRate), 'lastCut');

	// начинаем расставлять видео
	var videoLay = mainComp.layers.add(video);
	scaleCurLayer(videoLay, 'fill');
	videoLay.moveAfter(laysInMain.newsText[0]);
	videoLay.outPoint = firstCut;

	var flash = laysInMain.flash[0];
	flash.startTime = firstCut - mainComp.frameDuration * 11;

	var secondVidCut = mainComp.layers.add(video);
	scaleCurLayer(secondVidCut, 'width');
	secondVidCut.inPoint = firstCut;
	secondVidCut.outPoint = lastCut;
	secondVidCut.moveAfter(laysInMain.newsText[0]);

	secondVidCut.transform.position.setValue([mainComp.width / 2, mainComp.height * 0.75 + inObj.aeInput.offset]);

	var lastVidCut = mainComp.layers.add(video);
	scaleCurLayer(lastVidCut, 'fill');
	lastVidCut.inPoint = lastCut;
	lastVidCut.moveAfter(laysInMain.newsText[0]);

	laysInMain.newsText[0].outPoint = lastCut;

	laysInMain.finCut[0].startTime = lastCut - (laysInMain.finCut[0].marker.keyTime(1) - laysInMain.finCut[0].startTime);

	if (firstPic) {
		var firstPicLay = mainComp.layers.add(firstPic);
		firstPicLay.moveBefore(videoLay);
		firstPicLay.outPoint = videoLay.outPoint;
		scaleCurLayer(firstPicLay, 'fill');
		var randScale = getRandomInt(7, 18);
		var scaleDir = '[s[0],s[1]], [s[0]+' + randScale + ',s[1]+' + randScale + ']';
		if (getRandomInt(100) > 50) {
			scaleDir = '[s[0]+' + randScale + ',s[1]+' + randScale + '],[s[0],s[1]]';
		}

		firstPicLay.transform.scale.expression = 's=transform.scale;\reaseOut(time, inPoint, outPoint, ' + scaleDir + ')';
		// panLayerInComp(firstPicLay, mainComp);
	}

	var newsTextLay = findLayerInCompByComment(newsTextComp, ['text']).text[0];

	setStyledTextInLayer(newsTextLay, inObj.aeInput.newsText[0]);

	// =========================================================================================
	// раскладываем картинки новости между firstCut и lastCut
	// =========================================================================================
	// на сколько секунд точка деления может уехать от идеальной, в обе стороны
	var PIC_JITTER = 2;

	var picItems = newsPic.files;
	var cutPoints = buildCutPoints(firstCut, lastCut, picItems.length, PIC_JITTER, mainComp.frameRate);

	for (var p = 0; p < picItems.length; p++) {
		var segStart = cutPoints[p];
		var segDuration = cutPoints[p + 1] - segStart;

		// своя копия композиции-заготовки на каждую картинку: у них разная длительность
		var picComp = screenComp.duplicate();
		picComp.name = 'pic ' + (p + 1);
		picComp.duration = segDuration;

		var picLay = picComp.layers.add(picItems[p], segDuration);
		picLay.startTime = 0;
		picLay.inPoint = 0;
		picLay.outPoint = segDuration;

		panLayerInComp(picLay, picComp);

		var picCompLay = mainComp.layers.add(picComp);
		picCompLay.startTime = segStart;
		picCompLay.moveAfter(laysInMain.newsText[0]);
		picCompLay.transform.position.setValue([mainComp.width / 2, mainComp.height / 4]);
	}

	// =========================================================================================
	// титры: раскладываем текст из JSON по таймингам
	// =========================================================================================
	// минимальная длина титра, если вставлять в разрыв нечего
	var MIN_CUE_MS = 200;

	titleComp.frameRate = mainComp.frameRate;

	var titleLays = findLayerInCompByComment(titleComp, ['text']);
	if (titleLays.text.length === 0) {
		throw new Error('в композиции титров нет слоя с комментарием "text"');
	}
	var titleSrcLay = titleLays.text[0];
	// var titleAnimLay = titleLays.titleAnim.length > 0 ? titleLays.titleAnim[0] : undefined;

	var titleData = readJsonFile(inObj.aeInput.title[0]);
	if (titleData === null) {
		throw new Error('не прочитался JSON титров: ' + inObj.aeInput.title[0]);
	}

	// whisper отдаёт часть записей с уехавшими таймингами — чиним до раскладки
	var cues = normalizeCueTimings(titleData.sentences, MIN_CUE_MS);
	var titlesEnd = setTitlesByTimings(titleSrcLay, cues);

	// композиция титров заканчивается там же, где последний титр
	assertFinite(titlesEnd, 'titlesEnd (конец последнего титра)');
	titleComp.duration = titlesEnd;
	// образцы больше не нужны: все копии уже созданы
	titleSrcLay.remove();
	// if (titleAnimLay) {
	// 	titleAnimLay.remove();
	// }

	// =========================================================================================
	// длительность главной композиции, сохранение и рендер
	// =========================================================================================
	// по outPoint последнего куска, а НЕ по длительности исходника: fps у них могут
	// отличаться, и тогда длительность в секундах не совпадёт
	assertFinite(lastVidCut.outPoint, 'lastVidCut.outPoint');
	// outPoint = startTime + длительность исходника — она не кратна кадру композиции
	// (другой fps, аудио длиннее видео). AE округляет длительность композиции ВВЕРХ
	// до целого кадра, и хвостовая доля превращается в лишний пустой кадр.
	// Поэтому приводим к целому числу кадров
	mainComp.duration = Math.round(lastVidCut.outPoint * mainComp.frameRate) / mainComp.frameRate;

	// рабочая область — на всю новую длительность, от нуля.
	// Выставляем ДО items.add: шаблонный .aep мог принести свою, более короткую область,
	// и тогда рендер молча обрежется на ней
	mainComp.workAreaStart = 0;
	mainComp.workAreaDuration = mainComp.duration;

	clearRenderQueue();
	var RQ = app.project.renderQueue;
	var fileToRender = RQ.items.add(mainComp);

	// тот же диапазон дублируем явно на элементе очереди. Документация не говорит,
	// снимает ли он рабочую область в момент добавления или читает её на рендере,
	// а в шаблоне Render Settings пункт Time Span мог стоять не на «Work Area Only».
	// Явная установка делает диапазон верным при любом из вариантов
	// fileToRender.timeSpanStart = 0;
	// fileToRender.timeSpanDuration = mainComp.duration;

	// результат кладём в ту же папку и под тем же именем, что и targetPath
	var outFolder = pathDirname(inObj.targetPath);
	var outName = pathBasename(inObj.targetPath, pathExtname(inObj.targetPath));
	fileToRender.outputModule(1).file = File(pathJoin(outFolder, outName + '.[fileExtension]'));

	var finalFile = [fileToRender.outputModule(1).file.fsName];

	saveProject(inObj);
	RQ.render();

	closeProject();
	return finalFile; // что вернёшь — попадёт в result.json (data)
}
