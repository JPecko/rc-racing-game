import * as THREE from 'three';

/**
 * Medidas do piloto que o kart precisa de saber (o resto do piloto está em
 * ./driver/: esqueleto e pose em pose.ts, malhas em body.ts, texturas e
 * materiais, e as variações de cada piloto em persona.ts; o `DriverRig` em
 * driverRig.ts).
 */

/** ponto H: o centro das ancas, sentado no banco (referencial do kart) */
export const HIP_PIVOT = new THREE.Vector3(-0.16, 0.13, 0);
