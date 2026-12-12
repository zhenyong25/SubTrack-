import React from 'react';
import { createRoot } from 'react-dom/client';
import PokemonBattleSim from '../components/PokemonBattleSim';

createRoot(document.getElementById('root')!).render(<main className="mx-auto max-w-5xl p-3 text-textMain"><PokemonBattleSim /></main>);
