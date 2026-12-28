import type { CSSProperties } from 'react';
import Link from 'next/link';

import AnimationHero from '@/components/accueil/hero/AnimationHero';
import { ArrowRight, ArrowUpRight } from '@/components/site/Icons';
import { baseBouton } from '@/components/site/ui';
import { SEUIL_LARGE } from '@/lib/hero/cadrage';
import { asset } from '@/lib/site/asset';

const affiche = (cadre: 'large' | 'compact', largeurs: number[]) => largeurs.map((l) => `${asset(`/hero/affiche-${cadre}-${l}.webp`)} ${l}w`).join(', ');

const lienSombre =
  'group/lien inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-creme underline decoration-orange decoration-2 underline-offset-[6px] transition-colors duration-300 hover:text-orange';

/**
 * Hero de l'accueil : la presse de l'atelier imprime des t-shirts l'un après l'autre.
 *
 * Le texte et l'affiche viennent du serveur et s'affichent sans attendre JavaScript (l'entrée du
 * titre est en CSS pur). La scène 3D se superpose à l'affiche une fois la page chargée : voir
 * src/components/accueil/hero et docs/superpowers/specs/2026-12-28-hero-presse-3d-design.md.
 */
export default function Hero() {
  const delai = (ms: number) => ({ animationDelay: `${ms}ms` });
  const ligne = (i: number) => ({ '--i': i }) as CSSProperties;

  return (
    <section className="hero relative isolate overflow-hidden text-creme">
      <div className="mx-auto grid w-full max-w-[90rem] lg:min-h-[clamp(36rem,calc(100svh-9.875rem),58rem)] lg:grid-rows-[3fr_1fr]">
        <div className="relative z-10 px-4 pt-7 sm:px-8 sm:pt-12 lg:max-w-[47rem] lg:self-end lg:pt-10">
          <h1 className="titre-geant whitespace-nowrap text-[clamp(2.7rem,12.6vw,4.9rem)] lg:text-[clamp(3.6rem,calc(8.4vw-1.45rem),6.75rem)]">
            <span className="ligne">
              <span style={ligne(0)}>Tes idées.</span>
            </span>
            <span className="ligne">
              <span style={ligne(1)} className="accent-serif impression pb-[0.08em]">
                Notre impression.
              </span>
            </span>
            <span className="ligne">
              <span style={ligne(2)}>Ton identité.</span>
            </span>
          </h1>
          <div className="animate-surgit" style={delai(420)}>
            <p className="mt-4 max-w-[27rem] text-base leading-relaxed text-creme/80 sm:text-lg lg:mt-6 lg:max-w-[min(27rem,36vw)]">
              Crée des t-shirts, des cadeaux et des souvenirs qui te ressemblent, imprimés à Brazzaville.
            </p>
            <Link href="/personnalisation" className={`${baseBouton} mt-5 bg-orange px-7 py-4 text-base text-encre hover:bg-creme lg:mt-7`}>
              Personnaliser mon t-shirt
              <ArrowUpRight className="h-5 w-5 transition-transform duration-300 ease-sortie group-hover/bouton:rotate-45" />
            </Link>
          </div>
        </div>

        <AnimationHero>
          {/* Sur un écran tactile, la scène est dessinée à 1,5 point par pixel au plus (QUALITES) :
              une affiche plus fine serait plus lourde sans rien apporter. */}
          <picture>
            <source media={`(min-width: ${SEUIL_LARGE}px)`} srcSet={affiche('large', [900, 1080, 1500])} sizes="(min-width: 1024px) 60vw, (min-resolution: 1.5x) 33rem, 44rem" />
            <img
              src={asset('/hero/affiche-compact-960.webp')}
              srcSet={affiche('compact', [640, 960])}
              sizes="(min-resolution: 2.5x) 50vw, (min-resolution: 1.5x) 75vw, 100vw"
              width={960}
              height={960}
              fetchPriority="high"
              alt="Presse à chaud de l’atelier. Devant elle, un t-shirt blanc tout juste imprimé : « Porte ton histoire »."
              className="absolute inset-0 h-full w-full object-cover"
            />
          </picture>
        </AnimationHero>

        <div className="relative z-10 px-4 pb-10 pt-5 animate-surgit sm:px-8 lg:max-w-[min(42rem,43vw)] lg:self-start lg:pb-8" style={delai(560)}>
          <div className="flex flex-wrap gap-x-7 gap-y-1">
            <Link href="#collections" className={lienSombre}>
              Explorer les collections
              <ArrowRight className="h-4 w-4 transition-transform duration-300 ease-sortie group-hover/lien:translate-x-1" />
            </Link>
            <Link href="/univers/cadeaux" className={lienSombre}>
              Offrir un cadeau
              <ArrowRight className="h-4 w-4 transition-transform duration-300 ease-sortie group-hover/lien:translate-x-1" />
            </Link>
          </div>
          <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm text-creme/70">
            {['Dès 1 pièce', 'Prix en FCFA', 'Paiement MTN MoMo', 'Aide sur WhatsApp'].map((point) => (
              <li key={point} className="flex items-center gap-2">
                <span aria-hidden className="h-1 w-1 rounded-full bg-orange" />
                {point}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
