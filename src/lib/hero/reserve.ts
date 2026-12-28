// Visuels chargés à l'avance : chacun n'est demandé qu'une fois, redemandé s'il a manqué, et tous
// sont libérés à la fermeture.

export class Reserve<T extends { dispose: () => void }> {
  private readonly recus = new Map<number, T>();
  private readonly enRoute = new Map<number, Promise<T | null>>();
  /** Change à la fermeture : ce qui a été demandé avant n'est plus attendu. */
  private session = 0;

  constructor(
    private readonly charger: (rang: number) => Promise<T>,
    /** Appelé quand un visuel arrive et qu'il est encore attendu. */
    private readonly recevoir: (visuel: T) => void = () => {},
  ) {}

  get disponibles(): ReadonlySet<number> {
    return new Set(this.recus.keys());
  }

  lire(rang: number): T | null {
    return this.recus.get(rang) ?? null;
  }

  /** Le visuel, ou null si la réserve a été fermée entre-temps. Rejette s'il n'a pas pu être chargé. */
  demander(rang: number): Promise<T | null> {
    const recu = this.recus.get(rang);
    if (recu) return Promise.resolve(recu);
    const attendu = this.enRoute.get(rang);
    if (attendu) return attendu;
    const session = this.session;
    const demande = this.charger(rang).then(
      (visuel) => {
        if (session !== this.session) {
          visuel.dispose();
          return null;
        }
        this.enRoute.delete(rang);
        this.recus.set(rang, visuel);
        this.recevoir(visuel);
        return visuel;
      },
      (erreur) => {
        if (session === this.session) this.enRoute.delete(rang);
        throw erreur;
      },
    );
    this.enRoute.set(rang, demande);
    return demande;
  }

  fermer(): void {
    this.session++;
    this.recus.forEach((visuel) => visuel.dispose());
    this.recus.clear();
    this.enRoute.clear();
  }
}
