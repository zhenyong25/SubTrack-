import React, { memo, useRef } from 'react';
import { Wifi as Contactless, Layers } from 'lucide-react';

const PaymentScene = memo(function PaymentScene({ paused }: { paused: boolean }) {
  const stage = useRef<HTMLDivElement>(null);

  function tilt(x: number, y: number) {
    if (paused) return;
    stage.current?.style.setProperty('--pitch', `${-y * 18}deg`);
    stage.current?.style.setProperty('--yaw', `${x * 28}deg`);
  }

  return (
    <div className="payment-scene" aria-hidden="true" ref={stage} data-paused={paused}
      onPointerMove={event => {
        const box = event.currentTarget.getBoundingClientRect();
        tilt((event.clientX - box.left) / box.width - .5, (event.clientY - box.top) / box.height - .5);
      }}
      onPointerLeave={() => tilt(0, 0)}>
      <svg className="payment-orbits" viewBox="0 0 600 420" fill="none">
        {[0, 1, 2].map(i => (
          <ellipse key={i} cx="300" cy="210" rx={292 + i * 34} ry={126 + i * 23}
            transform="rotate(-19 300 210)" stroke="#56efd9" opacity={.32 - i * .1} />
        ))}
        {Array.from({ length: 72 }, (_, i) => (
          <circle key={i} cx={(i * 137) % 634 - 17} cy={(i * i * 47) % 433}
            r={i % 4 === 0 ? 1.6 : .8} fill="#93fff3" opacity={.22 + i % 5 * .12} />
        ))}
        {[[112,105],[450,34],[506,319],[62,303]].map(([x,y], i) => (
          <path key={x} transform={`translate(${x} ${y}) scale(${i % 2 ? .57 : 1})`}
            d="M0 -12 Q1 -1 10 0 Q1 1 0 12 Q-1 1 -10 0 Q-1 -1 0 -12" fill="#adfff0" />
        ))}
      </svg>
      <div className="payment-stage">
        <div className="payment-card payment-back"><Contactless /></div>
        <div className="payment-card payment-front">
          <svg viewBox="0 0 340 210" className="payment-lines" fill="none" stroke="white" strokeWidth=".65">
            {Array.from({ length: 40 }, (_, i) => (
              <path key={i} d={`M${64 + i * 6} 220 C${240 + i * 4} 170 ${135 + i * 5} 30 355 ${-39 + i * 4}`} />
            ))}
          </svg>
          <div className="payment-brand"><Layers />SubTrack</div>
          <svg viewBox="0 0 46 35" className="payment-chip" fill="none" stroke="#805724">
            <path d="M0 11H15L6 0M0 24H15L6 35M46 11H31L40 0M46 24H31L40 35" />
            <rect x="15" y="9" width="16" height="17" rx="4" />
          </svg>
          <Contactless />
          <span>•••• &nbsp; 4829</span>
          <i />
        </div>
        {['left','right','bottom'].map(position => (
          <div key={position} className={`payment-coin coin-${position}`}><b>$</b></div>
        ))}
      </div>
    </div>
  );
});

export default PaymentScene;
