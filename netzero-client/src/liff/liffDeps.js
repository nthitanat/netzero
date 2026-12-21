import { createContext, useContext } from 'react';
import * as liffSdk from './liffSdk';
import { createLineAccount, forgetLineSession, renewLineSession, signInWithLine } from './liffSession';
import { liffApi } from './liffApi';
import { liffConnect } from './liffConnect';
import { liffAsem } from './liffAsem';

// What the LIFF pages depend on, in one context so tests can give fakes.
const defaults = { sdk: liffSdk, api: liffApi, connect: liffConnect, asem: liffAsem, signInWithLine, createLineAccount,
  forgetLineSession, renewLineSession };
const LiffDeps = createContext(defaults);

export const LiffDepsProvider = LiffDeps.Provider;
export const useLiffDeps = () => useContext(LiffDeps);
