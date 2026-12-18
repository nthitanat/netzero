import { createContext, useContext } from 'react';
import * as liffSdk from './liffSdk';
import { createLineAccount, signInWithLine } from './liffSession';
import { liffApi } from './liffApi';

// What the LIFF pages depend on, in one context so tests can give fakes.
const defaults = { sdk: liffSdk, api: liffApi, signInWithLine, createLineAccount };
const LiffDeps = createContext(defaults);

export const LiffDepsProvider = LiffDeps.Provider;
export const useLiffDeps = () => useContext(LiffDeps);
