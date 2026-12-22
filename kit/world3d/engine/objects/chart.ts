// Объект `chart` (design Д8): свечи «лак» (скруглённый куб, MeshPhysicalMaterial), тени-цилиндры,
// живая свеча (свечение 0,7, ×1,12), вырастание новой, лента, линии цен и линия текущей цены.
// Числа и материалы — как у образца (`den_live.html`). Данные — `ChartObjectModel` от хозяина
// на каждый кадр; здесь ни времени, ни случайности.
//
// Вызовов отрисовки на кадр: тела и тени роста и падения (4 `InstancedMesh`), живая свеча и её
// тень, линии цен (1 `InstancedMesh`), линия цены.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CHART_GRID_RIGHT, CHART_GRID_Z, chartGridLeft, chartLiveX, chartMidY, chartPriceY, type ChartObjectModel } from '../../chart-model';
import type { ChartObjectProps } from '../../defaults';
import { normalizeChartProps } from '../../normalize';
import type { Vec3, World3DObjectV1 } from '../../types';
import type { WorldObject3d } from '../registry';

/** Свечей в окне не больше (поле «Свечей на экране» — до 300). */
const CAPACITY = 640;
const MAX_GRID = 14;

const isModel = (m: unknown): m is ChartObjectModel =>
	!!m && typeof m === 'object' && Array.isArray((m as ChartObjectModel).candles) && typeof (m as ChartObjectModel).range === 'object';

export function createChartObject(): WorldObject3d {
	let props: ChartObjectProps = normalizeChartProps({});
	const group = new THREE.Group();
	group.name = 'chart';

	const bodyGeo = new RoundedBoxGeometry(1, 1, 1, 2, 0.12);
	const wickGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
	const gridGeo = new THREE.BoxGeometry(1, 0.008, 0.008);
	const lineGeo = new THREE.BoxGeometry(1, 0.009, 0.009);
	lineGeo.translate(-0.5, 0, 0);

	const physical = (emissive: number) =>
		new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: props.roughness, metalness: props.metalness, clearcoat: props.clearcoat, clearcoatRoughness: props.clearcoatRoughness, emissive: 0xffffff, emissiveIntensity: emissive });
	const mat = { up: physical(props.emissive), down: physical(props.emissive), liveUp: physical(props.liveEmissive), liveDown: physical(props.liveEmissive) };
	const gridMat = new THREE.MeshBasicMaterial({ color: props.gridColor, transparent: true, opacity: props.gridOpacity, depthWrite: false });
	const lineMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 });

	const instanced = (geo: THREE.BufferGeometry, m: THREE.Material, n: number) => {
		const mesh = new THREE.InstancedMesh(geo, m, n);
		mesh.count = 0;
		mesh.frustumCulled = false;
		mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
		group.add(mesh);
		return mesh;
	};
	const bodies = { up: instanced(bodyGeo, mat.up, CAPACITY), down: instanced(bodyGeo, mat.down, CAPACITY) };
	const wicks = { up: instanced(wickGeo, mat.up, CAPACITY), down: instanced(wickGeo, mat.down, CAPACITY) };
	const liveBody = new THREE.Mesh(bodyGeo, mat.liveUp);
	const liveWick = new THREE.Mesh(wickGeo, mat.liveUp);
	group.add(liveBody, liveWick);
	const grid = instanced(gridGeo, gridMat, MAX_GRID);
	const priceLine = new THREE.Mesh(lineGeo, lineMat);
	group.add(priceLine);

	let colors = { up: '', down: '' };
	let last: { model: ChartObjectModel; liveX: number; focusY: number; minY: number; maxY: number; firstX: number } | null = null;

	const m4 = new THREE.Matrix4();
	const pos = new THREE.Vector3();
	const scl = new THREE.Vector3();
	const rot = new THREE.Quaternion();
	const put = (mesh: THREE.InstancedMesh, i: number, x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
		pos.set(x, y, z);
		scl.set(sx, sy, sz);
		m4.compose(pos, rot, scl);
		mesh.setMatrixAt(i, m4);
	};

	const applyMaterials = () => {
		for (const m of [mat.up, mat.down, mat.liveUp, mat.liveDown]) {
			m.roughness = props.roughness;
			m.metalness = props.metalness;
			m.clearcoat = props.clearcoat;
			m.clearcoatRoughness = props.clearcoatRoughness;
		}
		mat.up.emissiveIntensity = mat.down.emissiveIntensity = props.emissive;
		mat.liveUp.emissiveIntensity = mat.liveDown.emissiveIntensity = props.liveEmissive;
		gridMat.color.set(props.gridColor);
		gridMat.opacity = props.gridOpacity;
	};

	const setColors = (up: string, down: string) => {
		if (colors.up === up && colors.down === down) return;
		colors = { up, down };
		for (const [m, c] of [
			[mat.up, up],
			[mat.liveUp, up],
			[mat.down, down],
			[mat.liveDown, down],
		] as const) {
			m.color.set(c);
			m.emissive.set(c);
		}
	};

	return {
		group,
		update(obj: World3DObjectV1) {
			props = normalizeChartProps(obj.props);
			applyMaterials();
		},
		frame(model: unknown) {
			const counts = { bu: 0, bd: 0, wu: 0, wd: 0 };
			liveBody.visible = liveWick.visible = false;
			priceLine.visible = false;
			grid.count = 0;
			if (!isModel(model) || !model.candles.length) {
				for (const k of ['up', 'down'] as const) bodies[k].count = wicks[k].count = 0;
				last = null;
				return;
			}
			setColors(model.up, model.down);
			const n = Math.min(model.candles.length, CAPACITY);
			const list = model.candles.slice(-n);
			const range = model.range;
			const Y = (p: number) => chartPriceY(props, range, p);
			let minY = Infinity;
			let maxY = -Infinity;
			for (let i = 0; i < n; i++) {
				const c = list[i];
				const isLast = i === n - 1;
				const live = isLast && model.live;
				const up = c.c >= c.o;
				// Не 0: вырожденная матрица даёт NaN в нормалях, а свечение (bloom) разносит NaN на весь кадр.
				const g = isLast ? Math.max(1e-3, Math.min(1, model.grow)) : 1;
				const x = (i - (n - 1) + model.rail) * props.step;
				const yo = Y(c.o);
				const yc = Y(c.c);
				const yh = Y(c.h);
				const yl = Y(c.l);
				minY = Math.min(minY, yl);
				maxY = Math.max(maxY, yh);
				const s = live ? props.liveScale : 1;
				const bodyH = Math.max(0.02, Math.abs(yc - yo)) * g;
				const wickH = Math.max(0.001, (yh - yl) * g);
				if (live) {
					liveBody.material = liveWick.material = up ? mat.liveUp : mat.liveDown;
					liveBody.position.set(x, (yo + yc) / 2, 0);
					liveBody.scale.set(props.width * s, bodyH, props.width * s);
					liveWick.position.set(x, (yh + yl) / 2, 0);
					liveWick.scale.set(props.wick, wickH, props.wick);
					liveBody.visible = liveWick.visible = true;
					continue;
				}
				if (up) {
					put(bodies.up, counts.bu++, x, (yo + yc) / 2, 0, props.width, bodyH, props.width);
					put(wicks.up, counts.wu++, x, (yh + yl) / 2, 0, props.wick, wickH, props.wick);
				} else {
					put(bodies.down, counts.bd++, x, (yo + yc) / 2, 0, props.width, bodyH, props.width);
					put(wicks.down, counts.wd++, x, (yh + yl) / 2, 0, props.wick, wickH, props.wick);
				}
			}
			bodies.up.count = counts.bu;
			bodies.down.count = counts.bd;
			wicks.up.count = counts.wu;
			wicks.down.count = counts.wd;
			for (const mesh of [bodies.up, bodies.down, wicks.up, wicks.down]) mesh.instanceMatrix.needsUpdate = true;

			const gx0 = chartGridLeft(props, n);
			if (props.gridLines) {
				let gi = 0;
				for (const p of model.grid) {
					if (gi >= MAX_GRID) break;
					put(grid, gi++, (gx0 + CHART_GRID_RIGHT) / 2, Y(p), CHART_GRID_Z, CHART_GRID_RIGHT - gx0, 1, 1);
				}
				grid.count = gi;
				grid.instanceMatrix.needsUpdate = true;
			}
			const lastC = list[n - 1];
			const yNow = Y(lastC.c);
			if (props.priceLine) {
				lineMat.color.set(lastC.c >= lastC.o ? model.up : model.down);
				priceLine.position.set(CHART_GRID_RIGHT, yNow, 0);
				priceLine.scale.set(CHART_GRID_RIGHT - gx0, 1, 1);
				priceLine.visible = true;
			}
			last = { model, liveX: chartLiveX(props, model.rail), focusY: Y(model.focus), minY, maxY, firstX: (-(n - 1) + model.rail) * props.step };
		},
		target(): Vec3 | null {
			// Камера смотрит на место живой свечи (x = 0: лента едет, камера — нет), по высоте — на цену.
			return last ? [0, last.focusY, 0] : [0, chartMidY(props), 0];
		},
		restY: () => chartMidY(props),
		glowAt() {
			if (!last || !last.model.trend) return null;
			return { local: [last.liveX, 0, 0] as Vec3, color: last.model.trend > 0 ? last.model.up : last.model.down, amount: Math.min(1, Math.abs(last.model.trend)) };
		},
		bounds() {
			if (!last) return null;
			const w = props.width * props.liveScale;
			return new THREE.Box3(new THREE.Vector3(last.firstX - w, Math.min(last.minY, props.base), -w), new THREE.Vector3(last.liveX + w, Math.max(last.maxY, props.base + props.height), w));
		},
		dispose() {
			for (const g of [bodyGeo, wickGeo, gridGeo, lineGeo]) g.dispose();
			for (const m of [mat.up, mat.down, mat.liveUp, mat.liveDown, gridMat, lineMat]) m.dispose();
			for (const mesh of [bodies.up, bodies.down, wicks.up, wicks.down, grid]) mesh.dispose();
		},
	};
}
