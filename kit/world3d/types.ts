// Формат 3D-мира `World3DV1` (openspec/changes/add-chart-3d, design Д1) — в договоре плагинов
// (`kit/plugin/contract.ts`, копия — сайт). Здесь — переэкспорт для кода `kit/world3d/`.

export type {
	Vec3,
	World3DAnchorV1,
	World3DBackgroundKind,
	World3DCameraV1,
	World3DColor,
	World3DFogFade,
	World3DFogV1,
	World3DLightKind,
	World3DLightV1,
	World3DObjectTypeV1,
	World3DObjectV1,
	World3DTransformV1,
	World3DV1,
} from '../plugin/contract';
export { WORLD3D_ID, WORLD3D_LIMITS } from '../plugin/contract';
