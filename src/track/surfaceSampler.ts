import type { Vehicle } from '../physics/vehicle';
import type { Surface } from '../physics/surfaces';
import type { Track, TrackQuery } from './track';
import { kerbHeightAt } from './kerbProfile';

/**
 * Piso debaixo de cada roda. Enquanto `Car.step` aceita um só piso, a
 * mistura das quatro rodas é passada como um piso "médio" (ponderado pela
 * carga de cada roda), o que já faz sentir corretores e zonas mistas.
 * Quando o carro aceitar um piso por roda, usa-se `wheels` diretamente.
 */
export class WheelSurfaceSampler {
  /** piso sob cada roda: FL, FR, RL, RR */
  readonly wheels: Surface[];
  /** piso combinado (objeto reutilizado, não guardar referências) */
  readonly blended: Surface;
  /** altura do chão debaixo de cada roda acima do asfalto (corretores; m) */
  readonly heights = [0, 0, 0, 0];
  private readonly q: TrackQuery = { index: 0, lateral: 0, distance: 0 };

  constructor(private readonly track: Track) {
    const s0 = track.surfaceAt(0);
    this.wheels = [s0, s0, s0, s0];
    this.blended = { ...s0 };
  }

  /**
   * Atualiza o piso de cada roda; `hint` = índice atual do carro na pista.
   * `gripScale` (opcional): aderência relativa de cada roda (roda descarregada num
   * corretor, physics/kerbRide.ts).
   */
  update(car: Vehicle, hint: number, gripScale?: readonly number[]): Surface {
    const cos = Math.cos(car.yaw);
    const sin = Math.sin(car.yaw);
    let wsum = 0;
    let grip = 0, stiff = 0, slide = 0, roll = 0, dust = 0;
    for (let i = 0; i < 4; i++) {
      const lx = car.wheelX[i];
      const ly = car.wheelY[i];
      const x = car.x + lx * cos - ly * sin;
      const z = car.z - lx * sin - ly * cos;
      const s = this.track.surfaceAtPoint(x, z, hint, this.q);
      this.wheels[i] = s;
      this.heights[i] = s.id === 'kerb' ? kerbHeightAt(this.track, this.q.index, this.q.lateral) : 0;
      // carga da roda do passo anterior (0 no primeiro passo → peso igual)
      const w = car.wheels[i].load > 0 ? car.wheels[i].load : 1;
      wsum += w;
      grip += s.grip * w * (gripScale ? gripScale[i] : 1);
      stiff += s.stiffness * w;
      slide += s.slideRatio * w;
      roll += s.rolling * w;
      dust += s.dust * w;
    }
    const b = this.blended;
    const dominant = this.dominant();
    b.id = dominant.id;
    b.name = dominant.name;
    b.color = dominant.color;
    b.dustColor = dominant.dustColor;
    b.grip = grip / wsum;
    b.stiffness = stiff / wsum;
    b.slideRatio = slide / wsum;
    b.rolling = roll / wsum;
    b.dust = dust / wsum;
    return b;
  }

  /** piso da maioria das rodas (para o HUD e o pó) */
  dominant(): Surface {
    const [a, b, c, d] = this.wheels;
    if (a === b || a === c || a === d) return a;
    if (b === c || b === d) return b;
    return c;
  }
}
