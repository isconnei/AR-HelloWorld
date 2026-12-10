import type { AvatarConfig } from '../instance';
import type { AvatarBody } from './AvatarBody';
import { GltfAvatar } from './GltfAvatar';
import { ProceduralKingfisher } from './ProceduralKingfisher';

/** Valores iniciales del modelo GLB del martín pescador (T05). */
export const GLTF_DEFAULTS = { lengthMeters: 0.3, yawOffsetDeg: 45, flapSpeed: 3 };

/**
 * Crea el avatar de la instancia. `sizeOverride` viene de ?size= (tamaño respecto al de la instancia).
 * Si el .glb no carga (sin red, archivo dañado), vuelve al martín pescador procedural.
 */
export async function createAvatar(avatar: AvatarConfig, sizeOverride: number | null): Promise<AvatarBody> {
  if (avatar.type === 'gltf' && avatar.model) {
    try {
      const url = /^https?:/.test(avatar.model) ? avatar.model : `${import.meta.env.BASE_URL}${avatar.model}`;
      const length = avatar.lengthMeters ?? GLTF_DEFAULTS.lengthMeters;
      return await GltfAvatar.load({
        url,
        lengthMeters: length * (sizeOverride ?? 1),
        yawOffsetDeg: avatar.yawOffsetDeg ?? GLTF_DEFAULTS.yawOffsetDeg,
        flapSpeed: avatar.flapSpeed ?? GLTF_DEFAULTS.flapSpeed,
      });
    } catch (error) {
      console.warn('[avatar] No se pudo cargar el modelo; uso el procedural.', error);
    }
  }
  return new ProceduralKingfisher(sizeOverride ?? avatar.size ?? 1.5);
}
