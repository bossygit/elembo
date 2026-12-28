// Matériaux de la scène : ceux des modèles, complétés par quelques lignes de shader.
//
// - presse : couleur, rugosité et métal viennent des sommets, le grain et l'ombrage d'une texture ;
// - textile : motif imprimé dans la matière, écrasement sous la presse, ombrage propre ;
// - film : transparent et brillant, avec le visuel tant qu'il n'est pas transféré.

import { Color, DoubleSide, type IUniform, MeshDepthMaterial, MeshStandardMaterial, ShaderChunk, type Texture, Vector3, Vector4 } from 'three';

import { HAUTEUR_TAPIS, RETRAIT_ENVERS, RETRAIT_PLATEAU } from '@/lib/hero/presse';

/**
 * Position dans le visuel (`surMotif`) et présence (`dedans`), à partir d'une coordonnée de zone. Le
 * bord est adouci sur un pixel : une lettre peut toucher le bord de l'image.
 */
const dansLeMotif = (zone: string) => `
        vec2 surMotif = (${zone} - uCadre.xy) * uCadre.zw;
        vec2 lisse = smoothstep(vec2(0.0), fwidth(surMotif), min(surMotif, 1.0 - surMotif));
        float dedans = lisse.x * lisse.y;`;

type Uniformes = Record<string, IUniform>;
type Greffe = { vertex?: [string, string][]; fragment?: [string, string][] };

/** Remplace un passage attendu. S'il a disparu (nouvelle version de three), l'erreur est franche. */
function remplacer(source: string, repere: string, code: string): string {
  if (!source.includes(repere)) throw new Error(`Bloc de shader introuvable : ${repere}`);
  return source.replace(repere, () => code);
}

/** Insère du code autour des blocs `#include <…>` de three ; `$` y désigne le bloc d'origine. */
function greffer(materiau: MeshStandardMaterial, cle: string, uniformes: Uniformes, { vertex = [], fragment = [] }: Greffe) {
  materiau.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniformes);
    const appliquer = (source: string, morceaux: [string, string][]) =>
      morceaux.reduce((s, [bloc, code]) => {
        const repere = bloc === 'debut' ? 'void main() {' : `#include <${bloc}>`;
        return remplacer(s, repere, code.replace('$', () => repere));
      }, source);
    shader.vertexShader = appliquer(shader.vertexShader, vertex);
    shader.fragmentShader = appliquer(shader.fragmentShader, fragment);
  };
  materiau.customProgramCacheKey = () => cle;
}

/** Recule un sommet dans la profondeur, sans le déplacer à l'écran (`recul` en mètres). */
const reculer = (recul: string) => `gl_Position.z -= projectionMatrix[3][2] * ${recul} / gl_Position.w;`;

/* ------------------------------------------------------------------ presse */

type Piece = {
  /** Plateau chauffant : sa face inférieure rayonne légèrement quand la presse chauffe. */
  chauffant?: { uChaleur: IUniform<number> };
  /** Plateau inférieur : reculé dans la profondeur, pour ne pas percer le tissu posé dessus. */
  retrait?: boolean;
};

export function preparerPresse(materiau: MeshStandardMaterial, { chauffant, retrait }: Piece = {}) {
  greffer(materiau, `presse${chauffant ? '-chauffante' : ''}${retrait ? '-retrait' : ''}`, chauffant ?? {}, {
    vertex: [
      ['debut', 'attribute vec2 _matiere;\nvarying vec2 vMatiere;\nvarying vec3 vLocal;\nvarying vec3 vNormaleLocale;\n$'],
      ['begin_vertex', '$\nvMatiere = _matiere;\nvLocal = position;\nvNormaleLocale = normal;'],
      ...(retrait ? ([['project_vertex', `$\n${reculer(String(RETRAIT_PLATEAU))}`]] as [string, string][]) : []),
    ],
    fragment: [
      ['debut', `varying vec2 vMatiere;\nvarying vec3 vLocal;\nvarying vec3 vNormaleLocale;\n${chauffant ? 'uniform float uChaleur;\n' : ''}$`],
      // Grain adouci : à cette distance, une peinture poudre reste unie.
      ['color_fragment', '$\nvec3 grain = mix(vec3(0.5), texture2D(aoMap, vAoMapUv).rgb, 0.4) * 2.0;\ndiffuseColor.rgb *= grain.b;'],
      ['roughnessmap_fragment', 'float roughnessFactor = clamp(vMatiere.x * grain.g, 0.05, 1.0);'],
      ['metalnessmap_fragment', 'float metalnessFactor = vMatiere.y;'],
      ...(chauffant
        ? ([
            [
              'emissivemap_fragment',
              `$
              // Face chauffante : 43 mm sous la charnière, tournée vers le bas quand la presse est fermée.
              float dessous = smoothstep(0.5, 0.95, -vNormaleLocale.y) * smoothstep(0.034, 0.040, -vLocal.y);
              vec2 plaque = abs(vec2(vLocal.x, vLocal.z - 0.273)) / 0.19;
              float coeur = 1.0 - 0.55 * smoothstep(0.35, 1.0, max(plaque.x, plaque.y));
              totalEmissiveRadiance += vec3(1.0, 0.22, 0.03) * uChaleur * 0.55 * dessous * coeur;`,
            ],
          ] as [string, string][])
        : []),
    ],
  });
}

/* ----------------------------------------------------------------- textile */

export type UniformesTextile = {
  /** Face chauffante : hauteur (repère de la scène) en z = 0, pente ; puis tassement du tissu. */
  uPlan: IUniform<Vector3>;
  uMotif: IUniform<Texture | null>;
  /** Place du motif dans la zone avant : x, y, 1/largeur, 1/hauteur. */
  uCadre: IUniform<Vector4>;
  uRevelation: IUniform<number>;
  uPorte: IUniform<number>;
};

export const creerUniformesTextile = (): UniformesTextile => ({
  uPlan: { value: new Vector3(1, 0, 0) },
  uMotif: { value: null },
  uCadre: { value: new Vector4(0, 0, 1, 1) },
  uRevelation: { value: 0 },
  uPorte: { value: 1 },
});

const TAPIS = HAUTEUR_TAPIS.toFixed(4);

/** Boucle des lampes, avec un filtre sur les contre-jours : sans ombre portée, ils traverseraient le t-shirt. */
const lampesDuTextile = () =>
  remplacer(
    ShaderChunk.lights_fragment_begin,
    'getDirectionalLightInfo( directionalLight, directLight );',
    `getDirectionalLightInfo( directionalLight, directLight );
    // Une lampe placée derrière ne touche que les bords fuyants du tissu, sur les côtés du t-shirt :
    // un pli au milieu du torse en est caché. (Une seule expression : three déroule cette boucle.)
    directLight.color *= mix(pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 3.0) * smoothstep(0.14, 0.22, vCote), 1.0, smoothstep(-0.15, 0.15, dot(directLight.direction, geometryViewDir)));`,
  );

export function preparerTextile(materiau: MeshStandardMaterial, uniformes: UniformesTextile) {
  greffer(materiau, 'textile', uniformes, {
    vertex: [
      ['debut', 'attribute vec2 uv1;\nattribute vec2 _occlusion;\nuniform vec3 uPlan;\nvarying vec2 vZoneAvant;\nvarying vec2 vOcclusion;\nvarying float vCote;\n$'],
      [
        'project_vertex',
        `
        vZoneAvant = uv1;
        vOcclusion = _occlusion;
        vCote = abs(position.x);
        {
          // Le nœud n'a ni échelle ni cisaillement : l'inverse de sa rotation est sa transposée.
          vec3 monde = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vec2 hors = abs(monde.xz) - 0.184;
          float sous = 1.0 - smoothstep(0.0, 0.024, max(hors.x, hors.y));
          float sousPresse = sous * step(monde.y, ${TAPIS} + 0.03) * step(${TAPIS} - 0.004, monde.y);
          float tasse = ${TAPIS} + (monde.y - ${TAPIS}) * (1.0 - 0.4 * uPlan.z);
          float plafond = max(uPlan.x + uPlan.y * monde.z - 0.0003, ${TAPIS} + 0.0006);
          monde.y = mix(monde.y, min(tasse, plafond), sousPresse);
          transformed = (monde - modelMatrix[3].xyz) * mat3(modelMatrix);
        }
        $
        float envers = 1.0 - smoothstep(-0.15, 0.1, dot(normalize(transformedNormal), normalize(-mvPosition.xyz)));
        ${reculer(`${RETRAIT_ENVERS} * envers`)}`,
      ],
    ],
    fragment: [
      ['debut', 'uniform sampler2D uMotif;\nuniform vec4 uCadre;\nuniform float uRevelation;\nuniform float uPorte;\nvarying vec2 vZoneAvant;\nvarying vec2 vOcclusion;\nvarying float vCote;\n$'],
      [
        'color_fragment',
        `$${dansLeMotif('vZoneAvant')}
        vec4 encre = texture2D(uMotif, surMotif) * dedans * uRevelation * float(gl_FrontFacing);
        // Même noir, un coton renvoie 2 à 3 % de la lumière : ses plis restent visibles.
        diffuseColor.rgb = max(diffuseColor.rgb, vec3(0.0235, 0.024, 0.0265) * sampledDiffuseColor.rgb);
        // La maille reste lisible sous l'encre, atténuée.
        diffuseColor.rgb = diffuseColor.rgb * (1.0 - encre.a) + encre.rgb * mix(1.0, sampledDiffuseColor.g * 1.12, 0.45);`,
      ],
      ['roughnessmap_fragment', '$\nroughnessFactor = mix(roughnessFactor, 0.5, encre.a);'],
      ['lights_fragment_begin', lampesDuTextile()],
      // Les reflets orange du studio sont pour la presse ; sur un coton clair ou une encre noire, ils
      // feraient des taches.
      [
        'lights_fragment_maps',
        `$
        iblIrradiance = mix(iblIrradiance, vec3(luminance(iblIrradiance)), 0.85);
        radiance = vec3(luminance(radiance));`,
      ],
      ['normal_fragment_maps', '$\nnormal = normalize(mix(normal, nonPerturbedNormal, encre.a * 0.5));'],
      [
        'aomap_fragment',
        `$
        float ombrage = mix(vOcclusion.x, vOcclusion.y, uPorte);
        if (!gl_FrontFacing) ombrage *= 0.4;
        reflectedLight.indirectDiffuse *= ombrage;
        reflectedLight.indirectSpecular *= ombrage;
        reflectedLight.directDiffuse *= mix(1.0, ombrage, gl_FrontFacing ? 0.35 : 0.8);
        // Duvet du coton : les bords fuyants accrochent un peu plus de lumière.
        float fuyant = pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 2.2);
        reflectedLight.indirectDiffuse += (0.35 * diffuseColor.rgb + 0.055) * fuyant * ombrage * (1.0 - encre.a) * float(gl_FrontFacing);`,
      ],
    ],
  });
}

/* -------------------------------------------------------------------- film */

export type UniformesFilm = {
  uMotif: IUniform<Texture | null>;
  uCadre: IUniform<Vector4>;
  uEncre: IUniform<number>;
  uOpacite: IUniform<number>;
};

export const creerUniformesFilm = (): UniformesFilm => ({
  uMotif: { value: null },
  uCadre: { value: new Vector4(0, 0, 1, 1) },
  uEncre: { value: 1 },
  uOpacite: { value: 0 },
});

export function creerMateriauFilm(uniformes: UniformesFilm): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: new Color('#cfd6dc'), roughness: 0.22, metalness: 0, side: DoubleSide, transparent: true, depthWrite: false, premultipliedAlpha: true, envMapIntensity: 0.35 });
  m.defines = { ...m.defines, USE_UV: '' };
  greffer(m, 'film', uniformes, {
    fragment: [
      ['debut', 'uniform sampler2D uMotif;\nuniform vec4 uCadre;\nuniform float uEncre;\nuniform float uOpacite;\n$'],
      [
        'color_fragment',
        `$${dansLeMotif('vUv')}
        vec4 encre = texture2D(uMotif, surMotif) * dedans * uEncre;
        // Tranche du film : un liseré clair, d'un pixel environ.
        vec2 tranche = min(vUv, 1.0 - vUv) / fwidth(vUv);
        float lisere = 1.0 - smoothstep(0.6, 1.8, min(tranche.x, tranche.y));
        diffuseColor = vec4(mix(diffuseColor.rgb, encre.rgb / max(encre.a, 0.001), encre.a), max(encre.a, mix(0.13, 0.4, lisere)));`,
      ],
      [
        'opaque_fragment',
        `
        // Les reflets s'ajoutent à ce qu'on voit au travers : ils ne dépendent pas de l'opacité.
        float reflet = max(totalSpecular.r, max(totalSpecular.g, totalSpecular.b));
        gl_FragColor = vec4(totalDiffuse * diffuseColor.a + totalSpecular, min(diffuseColor.a + reflet, 1.0)) * uOpacite;`,
      ],
      ['premultiplied_alpha_fragment', ''],
    ],
  });
  return m;
}

/** Ombre du film : une trame de points, plus dense sous le visuel, que le filtre d'ombre adoucit. */
export function creerOmbreFilm(uniformes: UniformesFilm): MeshDepthMaterial {
  const m = new MeshDepthMaterial({ side: DoubleSide });
  m.defines = { USE_UV: '' };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniformes);
    s.vertexShader = s.vertexShader.replace('void main() {', 'varying vec2 vFilm;\nvoid main() {\nvFilm = uv;');
    s.fragmentShader = s.fragmentShader.replace('void main() {', 'uniform sampler2D uMotif;\nuniform vec4 uCadre;\nuniform float uEncre;\nuniform float uOpacite;\nvarying vec2 vFilm;\nvoid main() {').replace(
      '#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>
${dansLeMotif('vFilm')}
      float densite = (0.22 + 0.6 * texture2D(uMotif, surMotif).a * dedans * uEncre) * uOpacite;
      vec2 q = mod(floor(gl_FragCoord.xy), 4.0);
      float trame = fract((q.x * 5.0 + q.y * 7.0 + mod(q.x * q.y, 3.0)) / 16.0 + 0.03);
      if (trame >= densite) discard;`,
    );
  };
  m.customProgramCacheKey = () => 'ombre-film';
  return m;
}
