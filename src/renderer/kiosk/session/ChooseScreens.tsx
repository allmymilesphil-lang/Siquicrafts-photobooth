import { useEffect, useRef, useState } from 'react';
import type { KioskProduct, KioskTemplate, Party } from '@shared/schemas/session';
import { formatPeso } from '@shared/util/money';
import { Icon } from '../../design-system/Icon';
import { drawParty } from '../guestArt';
import { samplePrint } from '../samplePrint';
import { GuestTop } from '../GuestTop';

const PARTY_CARDS: Array<{ id: Party; name: string; text: string }> = [
  { id: 'classic', name: 'Classic', text: 'Just you, or any small group' },
  { id: 'couple', name: 'Couple', text: 'Poses for two' },
  { id: 'barkada', name: 'Barkada', text: 'Room for everyone' },
  { id: 'family', name: 'Family', text: 'Extra time to get ready' }
];

const lowest = (products: KioskProduct[]) => (products.length ? Math.min(...products.map((p) => p.priceCentavos)) : null);

/** Who is in the photo: sets the pose ideas, and more time for families. */
export function PartyScreen({ products, onPick, onBack }: { products: KioskProduct[]; onPick: (p: Party) => void; onBack: () => void }) {
  const from = lowest(products);
  return (
    <div className="ks">
      <GuestTop title="Who is in the photo?" onBack={onBack} />
      <div className="parties">
        {PARTY_CARDS.map((c) => (
          <button key={c.id} type="button" className="party" onClick={() => onPick(c.id)}>
            <PartyArt party={c.id} />
            <span className="party__text">
              <strong>{c.name}</strong>
              <span>{c.text}</span>
              {from !== null && <em>{products.length > 1 ? 'from ' : ''}{formatPeso(from)}</em>}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function PartyArt({ party }: { party: Party }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const draw = () => {
      canvas.width = Math.max(1, canvas.clientWidth * devicePixelRatio);
      canvas.height = Math.max(1, canvas.clientHeight * devicePixelRatio);
      drawParty(canvas, party);
    };
    draw();
    window.addEventListener('resize', draw);
    return () => window.removeEventListener('resize', draw);
  }, [party]);
  return <canvas ref={ref} aria-hidden />;
}

/** The design as a finished print, with drawn characters in the photo spots. */
export function DesignPicture({ template: t, party }: { template: KioskTemplate; party: Party }) {
  const [src, setSrc] = useState(t.previewUrl);
  useEffect(() => {
    let on = true;
    void samplePrint(t, party).then((s) => on && setSrc(s));
    return () => {
      on = false;
    };
  }, [t, party]);
  return src ? <img src={src} alt="" draggable={false} /> : <Icon name="image" size={48} />;
}

/** All designs on offer, with their price. `products` is empty when the booth or the event does not sell prints. */
export function DesignScreen({
  templates: offered,
  products,
  party,
  suggest,
  hosted,
  onUse,
  onBack
}: {
  templates: KioskTemplate[] | null;
  products: KioskProduct[];
  party: Party;
  /** The guest said who is in the photo: designs that suit them come first. */
  suggest: boolean;
  /** The event pays for the prints. */
  hosted: boolean;
  onUse: (t: KioskTemplate, p: KioskProduct | null) => void;
  onBack: () => void;
}) {
  const [designId, setDesignId] = useState<string | null>(null);
  const [productId, setProductId] = useState<string | null>(null);
  if (offered === null) {
    return (
      <div className="ks">
        <GuestTop title="Choose your design" onBack={onBack} />
        <div className="ks__center">
          <div className="kspinner" />
        </div>
      </div>
    );
  }
  if (offered.length === 0) {
    return (
      <div className="ks">
        <GuestTop title="Choose your design" onBack={onBack} />
        <div className="ks__center">
          <h2 className="ks__h2">No designs are ready yet</h2>
          <p className="ks__body">Please ask our staff for help.</p>
          <button type="button" className="kbtn kbtn--primary" onClick={onBack}>
            <Icon name="back" size={30} /> Go back
          </button>
        </div>
      </div>
    );
  }
  const suits = (t: KioskTemplate) => suggest && t.parties.includes(party);
  const templates = [...offered.filter(suits), ...offered.filter((t) => !suits(t))];
  const design = templates.find((t) => t.id === designId) ?? templates[0]!;
  const fitting = (t: KioskTemplate) => products.filter((p) => p.formatId === t.formatId);
  const options = fitting(design);
  const product = options.find((p) => p.id === productId) ?? options[0] ?? null;
  return (
    <div className="ks">
      <GuestTop title="Choose your design" onBack={onBack} />
      <div className="tchoices" role="group" aria-label="Designs">
        {templates.map((t) => {
          const price = lowest(fitting(t));
          return (
            <button
              key={t.id}
              type="button"
              className="tchoice"
              aria-pressed={t.id === design.id}
              onClick={(e) => {
                setDesignId(t.id);
                e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
              }}
            >
              <span className="tchoice__img"><DesignPicture template={t} party={party} /></span>
              <span className="tchoice__name">{t.name}</span>
              <span className="tchoice__meta">
                {suits(t) && <span className="tchoice__tag">Suggested</span>}
                {t.photoSlots} photo{t.photoSlots === 1 ? '' : 's'}
                {price !== null && ` · ${fitting(t).length > 1 ? 'from ' : ''}${formatPeso(price)}`}
              </span>
            </button>
          );
        })}
      </div>
      <footer className="ks__foot">
        {options.length > 1 ? (
          <div className="chips" role="group" aria-label="Prints">
            {options.map((p) => (
              <button key={p.id} type="button" className="chip" aria-pressed={p.id === product?.id} onClick={() => setProductId(p.id)}>
                {p.name} · {formatPeso(p.priceCentavos)}
              </button>
            ))}
          </div>
        ) : (
          <p className="ks__note">
            {product ? [product.name, product.description].filter(Boolean).join(' · ') : hosted ? 'Your prints are included in this event.' : design.formatName}
          </p>
        )}
        <button type="button" className="kbtn kbtn--hot" onClick={() => onUse(design, product)}>
          <Icon name="camera" size={30} /> Use {design.name}
        </button>
      </footer>
    </div>
  );
}

/** Session Pass only: the design is chosen already, so the guest picks one of the products that print it. */
export function ProductScreen({ products, onPick, onBack }: { products: KioskProduct[]; onPick: (p: KioskProduct) => void; onBack: () => void }) {
  return (
    <div className="ks">
      <GuestTop title="What would you like?" onBack={onBack} />
      <div className="pchoices">
        {products.map((p) => (
          <button key={p.id} type="button" className="pchoice" onClick={() => onPick(p)}>
            <span className="pchoice__name">{p.name}</span>
            {p.description && <span className="pchoice__desc">{p.description}</span>}
            <span className="pchoice__meta">
              {p.formatName} · {p.copies} cop{p.copies === 1 ? 'y' : 'ies'}
            </span>
            <span className="pchoice__price">{formatPeso(p.priceCentavos)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
