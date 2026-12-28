
import React, { useState, useEffect } from 'react';
import { CurrencySelect } from './CurrencySelect';
import { Subscription, BillingCycle, DEFAULT_CATEGORIES, CardType, PaymentCard, PaymentCardKind } from '../types';
import { todayDate } from '../services/savingsGoalMath';
import { X, Plus, Check, DollarSign, Loader2, Tag, CreditCard as CardIcon, Users } from 'lucide-react';
import CardPicker from './CardPicker';
import ServicePicker from './ServicePicker';
import { findExactService } from '../services/serviceCatalog';
import { useServiceCatalog } from '../services/serviceCatalogStore';

interface AddSubscriptionProps {
  onSave: (sub: Omit<Subscription, 'id' | 'nextPaymentDate'>, newCard?: PaymentCard) => void | Promise<void>;
  onCancel: () => void;
  initialData?: Subscription;
  savedCards: PaymentCard[];
}

const COLORS = ['#ef4444', '#f97316', '#f59e0b', '#10b981', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899'];

const CARD_FIELD = 'block w-full min-w-0 rounded-lg border border-border bg-background p-2.5 text-sm font-normal text-textMain outline-none focus:border-primary focus:ring-2 focus:ring-primary/20';

const CARD_TYPES: { type: CardType, label: string }[] = [
    { type: 'Visa', label: 'Visa' },
    { type: 'Mastercard', label: 'Mastercard' },
    { type: 'Amex', label: 'Amex' },
    { type: 'Paypal', label: 'PayPal' },
    { type: 'ApplePay', label: 'Apple Pay' },
    { type: 'GooglePay', label: 'Google Pay' },
    { type: 'Other', label: 'Other' },
];

const AddSubscription: React.FC<AddSubscriptionProps> = ({ onSave, onCancel, initialData, savedCards }) => {
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [currency, setCurrency] = useState('SGD');
  const [cycle, setCycle] = useState<BillingCycle>(BillingCycle.Monthly);
  const [date, setDate] = useState(todayDate);
  
  // Card Selection Logic
  const [selectedCardId, setSelectedCardId] = useState('');
  const [addingCard, setAddingCard] = useState(false);
  // New Card Fields (if adding new)
  const [cardName, setCardName] = useState('');
  const [cardType, setCardType] = useState<CardType>('Other');
  const [cardKind, setCardKind] = useState<PaymentCardKind>('Credit');
  const [last4, setLast4] = useState('');

  const [category, setCategory] = useState('General');
  const [selectedColor, setSelectedColor] = useState(COLORS[5]);
  const [isShared, setIsShared] = useState(false);
  
  const [sharedWith, setSharedWith] = useState<string[]>([]);
  const [newShareName, setNewShareName] = useState('');
  
  const catalog = useServiceCatalog();
  const [serviceId, setServiceId] = useState<string>();
  const [logoUrl, setLogoUrl] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setAddingCard(false);
    if (initialData) {
        setName(initialData.name);
        setServiceId(initialData.serviceId);
        setLogoUrl(initialData.logoUrl);
        setPrice(initialData.price.toString());
        setCurrency(initialData.currency);
        setCycle(initialData.billingCycle);
        setDate(initialData.firstPaymentDate.split('T')[0]);
        setCategory(initialData.category);
        
        // Card handling
        if (initialData.cardId && savedCards.find(c => c.id === initialData.cardId)) {
            setSelectedCardId(initialData.cardId);
        } else if (initialData.cardName && initialData.cardName !== 'Cash' && initialData.cardName !== 'None') {
            // It was a legacy/manual card, select New but prefill
            setSelectedCardId('');
            setAddingCard(true);
            setCardName(initialData.cardName);
            if(initialData.cardType) setCardType(initialData.cardType);
            const linkedCard = savedCards.find(c => c.name === initialData.cardName);
            if (linkedCard?.kind) setCardKind(linkedCard.kind);
        } else {
            setSelectedCardId('');
        }

        setSelectedColor(initialData.color);
        if (initialData.sharedWith && initialData.sharedWith.length > 0) {
            setIsShared(true);
            setSharedWith(initialData.sharedWith);
        }
    } else {
        // If there are saved cards, defaulting to the first one is usually convenient, otherwise None
        if (savedCards.length > 0) setSelectedCardId(savedCards[0].id);
        else setSelectedCardId('');
    }
  }, [initialData, savedCards]);

  const addSharePerson = () => {
      if(newShareName.trim()) {
          setSharedWith([...sharedWith, newShareName.trim()]);
          setNewShareName('');
      }
  };

  const removeSharePerson = (idx: number) => {
      const newSw = [...sharedWith];
      newSw.splice(idx, 1);
      setSharedWith(newSw);
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    let finalCardName = 'Cash';
    let finalCardType = undefined;
    let finalCardId = undefined;
    let newCardObj = undefined;

    if (addingCard) {
        finalCardName = cardName.trim();
        finalCardType = cardType;
        newCardObj = {
            id: crypto.randomUUID(),
            name: finalCardName,
            type: cardType,
            kind: cardKind,
            last4Digits: last4,
            color: '#1e293b'
        };
        finalCardId = newCardObj.id;
    } else {
        const existing = savedCards.find(c => c.id === selectedCardId);
        if (existing) {
            finalCardName = existing.name;
            finalCardType = existing.type;
            finalCardId = existing.id;
        }
    }

    setIsSaving(true);
    try {
      await onSave({
        name: name.trim(),
        tags: initialData?.tags,
        serviceId: serviceId || findExactService(name, catalog.filter(s => s.is_active))?.id,
        logoUrl,
        price: parseFloat(price) || 0,
        currency,
        billingCycle: cycle,
        firstPaymentDate: date,
        category,
        cardName: finalCardName,
        cardType: finalCardType,
        cardId: finalCardId,
        color: selectedColor,
        sharedCount: isShared ? sharedWith.length + 1 : 1,
        sharedWith: isShared ? sharedWith : [],
        status: initialData ? initialData.status : 'Active',
        paymentHistory: initialData ? initialData.paymentHistory : {}
      }, newCardObj);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="bg-background min-h-screen pb-20 transition-colors duration-300">
      <div
        className="sticky top-0 bg-background/95 backdrop-blur z-10 px-4 pb-4 flex justify-between items-center border-b border-border"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 1rem)' }}
      >
        <button type="button" aria-label="Close subscription form" onClick={onCancel} disabled={isSaving} className="flex h-10 w-10 items-center justify-center rounded-xl text-secondary hover:bg-surface hover:text-textMain disabled:opacity-40">
          <X size={24} />
        </button>
        <h2 className="text-lg font-bold text-textMain">{initialData ? 'Edit Subscription' : 'New Subscription'}</h2>
        <div className="w-10" />
      </div>

      <div className="p-4 space-y-6 max-w-lg mx-auto animate-slide-up">
        
        <form onSubmit={handleSubmit} className="space-y-5">
          <ServicePicker name={name} serviceId={serviceId} logoUrl={logoUrl}
            onNameChange={value => { setName(value); setServiceId(undefined); setLogoUrl(undefined); }}
            onSelect={service => {
              setName(service.name);
              setServiceId(service.id);
              setLogoUrl(undefined);
              setCategory(service.category);
            }} />

          <div className="grid grid-cols-[2fr_1fr] gap-4">
            <div>
                <label htmlFor="subscription-price" className="block text-xs font-semibold text-secondary uppercase mb-1">
                  {cycle === BillingCycle.FreeTrial ? 'Future Cost' : 'Cost'}
                </label>
                <div className="relative">
                    <span className="absolute left-3 top-3 text-secondary"><DollarSign size={16} /></span>
                    <input id="subscription-price"
                    required
                    type="number" 
                    step="0.01"
                    value={price} 
                    onChange={e => setPrice(e.target.value)}
                    placeholder="0.00"
                    className="w-full bg-surface border border-border rounded-xl p-3 pl-9 text-textMain focus:border-primary outline-none no-spinner"
                    />
                </div>
            </div>
            <div>
                 <label htmlFor="subscription-currency" className="block text-xs font-semibold text-secondary uppercase mb-1">Currency</label>
                 <CurrencySelect id="subscription-currency"
                   value={currency}
                   onChange={e => setCurrency(e.target.value)}
                   className="w-full bg-surface border border-border rounded-xl p-3 text-textMain focus:border-primary outline-none text-sm" />
            </div>
          </div>

          <div>
             <label htmlFor="subscription-cycle" className="block text-xs font-semibold text-secondary uppercase mb-1">Cycle</label>
             <select id="subscription-cycle"
               value={cycle}
               onChange={e => setCycle(e.target.value as BillingCycle)}
               className="w-full bg-surface border border-border rounded-xl p-3 text-textMain focus:border-primary outline-none appearance-none"
             >
               {Object.values(BillingCycle).map(c => (
                 <option key={c} value={c}>{c}</option>
               ))}
             </select>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label id="subscription-payment-label" htmlFor={addingCard ? 'subscription-card-name' : 'subscription-selected-card-id'}
                className="text-xs font-semibold uppercase text-secondary">Payment method</label>
              <button type="button" onClick={() => setAddingCard(current => !current)}
                className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-primary transition-colors hover:bg-primary/10">
                {addingCard ? <><X size={14} /> Cancel</> : <><Plus size={15} /> Add card</>}
              </button>
            </div>
            {addingCard ? (
              <fieldset className="space-y-3 rounded-xl border border-border bg-surface p-3">
                <legend className="sr-only">New payment card</legend>
                <label className="block text-xs font-medium text-secondary">
                  Card name
                  <span className="relative mt-1 block">
                    <CardIcon size={17} className="absolute left-3 top-1/2 -translate-y-1/2" />
                    <input id="subscription-card-name" autoFocus required pattern=".*\S.*" type="text"
                      value={cardName} onChange={e => setCardName(e.target.value)}
                      placeholder="e.g. Citi PremierMiles" className={`${CARD_FIELD} pl-10`} />
                  </span>
                </label>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <label className="min-w-0 text-xs font-medium text-secondary">
                    Card type
                    <select value={cardKind} onChange={e => setCardKind(e.target.value as PaymentCardKind)} className={`${CARD_FIELD} mt-1`}>
                      <option value="Credit">Credit</option>
                      <option value="Debit">Debit</option>
                      <option value="MultiCurrency">Multi-currency</option>
                    </select>
                  </label>
                  <label className="min-w-0 text-xs font-medium text-secondary">
                    Network
                    <select value={cardType} onChange={e => setCardType(e.target.value as CardType)} className={`${CARD_FIELD} mt-1`}>
                      {CARD_TYPES.map(c => <option key={c.type} value={c.type}>{c.label}</option>)}
                    </select>
                  </label>
                  <label className="col-span-2 min-w-0 text-xs font-medium text-secondary sm:col-span-1">
                    Last 4 digits
                    <input type="text" inputMode="numeric" autoComplete="off" maxLength={4} value={last4}
                      onChange={e => setLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="Optional" className={`${CARD_FIELD} mt-1 tabular-nums`} />
                  </label>
                </div>
              </fieldset>
            ) : (
              <CardPicker id="subscription-selected-card-id" labelId="subscription-payment-label"
                cards={savedCards} value={selectedCardId} onChange={setSelectedCardId} cashOption />
            )}
          </div>

          {/* Shared Split Section */}
          <div className="bg-surface border border-border rounded-xl p-3">
              <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <Users size={18} className="text-primary" />
                    <span className="text-sm font-medium text-textMain">Split Bill?</span>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input type="checkbox" aria-label="Split this subscription" checked={isShared} onChange={e => setIsShared(e.target.checked)} className="sr-only peer" />
                    <div className="w-9 h-5 bg-gray-600 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-primary"></div>
                  </label>
              </div>
              
              {isShared && (
                  <div className="mt-3 pt-3 border-t border-border animate-fade-in">
                      <div className="space-y-2 mb-2">
                          {sharedWith.map((person, idx) => (
                              <div key={idx} className="flex justify-between items-center bg-background p-2 rounded-lg border border-border">
                                  <span className="text-sm text-textMain">{person}</span>
                                  <button type="button" aria-label={`Remove ${person} from split`} onClick={() => removeSharePerson(idx)} className="flex h-8 w-8 items-center justify-center rounded-lg text-secondary hover:bg-red-500/10 hover:text-red-500">
                                      <X size={14} />
                                  </button>
                              </div>
                          ))}
                      </div>
                      <div className="flex space-x-2">
                          <input 
                            type="text" 
                            value={newShareName}
                            onChange={e => setNewShareName(e.target.value)}
                            onKeyDown={e => {
                                if(e.key === 'Enter') {
                                    e.preventDefault();
                                    addSharePerson();
                                }
                            }}
                            placeholder="Add name"
                            aria-label="Person to split with"
                            className="flex-1 bg-background border border-border rounded-lg p-2 text-textMain text-sm focus:border-primary outline-none"
                          />
                          <button 
                            type="button" 
                            onClick={addSharePerson}
                            aria-label="Add person to split"
                            className="bg-primary/10 text-primary p-2 rounded-lg hover:bg-primary hover:text-white transition-colors"
                          >
                              <Plus size={18} />
                          </button>
                      </div>
                  </div>
              )}
          </div>

          <div>
            <label htmlFor="subscription-date" className="block text-xs font-semibold text-secondary uppercase mb-1">
               {cycle === BillingCycle.FreeTrial ? 'Trial Ends On' : 'First Payment'}
            </label>
            <input id="subscription-date"
              type="date"
              value={date}
              onChange={e => setDate(e.target.value)}
              className="w-full h-12 bg-surface border border-border rounded-xl px-3 text-textMain focus:border-primary outline-none [color-scheme:light] dark:[color-scheme:dark]"
            />
          </div>

          <div>
            <label htmlFor="subscription-category" className="block text-xs font-semibold text-secondary uppercase mb-1">Category</label>
            <div className="relative mb-2">
              <span className="absolute left-3 top-3 text-secondary"><Tag size={16} /></span>
              <input id="subscription-category"
                type="text" 
                value={category}
                onChange={e => setCategory(e.target.value)}
                placeholder="e.g. Entertainment"
                className="w-full bg-surface border border-border rounded-xl p-3 pl-9 text-textMain focus:border-primary outline-none"
              />
            </div>
            <div className="flex flex-wrap gap-2">
                {DEFAULT_CATEGORIES.map(cat => (
                    <button
                        key={cat}
                        type="button"
                        onClick={() => setCategory(cat)}
                        className={`text-[10px] px-2 py-1 rounded-md border transition-colors ${category === cat ? 'bg-primary text-white border-primary' : 'bg-surface text-secondary border-border hover:border-primary/50'}`}
                    >
                        {cat}
                    </button>
                ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-secondary uppercase mb-2">Color Tag</label>
            <div className="flex flex-wrap gap-3">
              {COLORS.map(c => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setSelectedColor(c)}
                  aria-label={`Use color ${c}`}
                  aria-pressed={selectedColor === c}
                  className={`w-10 h-10 rounded-full flex items-center justify-center transition-transform ${selectedColor === c ? 'scale-110 ring-2 ring-primary shadow-lg' : 'opacity-70'}`}
                  style={{ backgroundColor: c }}
                >
                  {selectedColor === c && <Check size={14} className="text-white" />}
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={isSaving}
            className="w-full bg-primary hover:opacity-90 text-white font-bold py-4 rounded-xl shadow-lg transition-all mt-6 flex items-center justify-center disabled:opacity-70"
          >
            {isSaving ? (
              <>
                <Loader2 size={18} className="mr-2 animate-spin" />
                Saving...
              </>
            ) : (
              initialData ? 'Update Subscription' : 'Save Subscription'
            )}
          </button>
        </form>
      </div>

    </div>
  );
};

export default AddSubscription;
