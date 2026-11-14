import axios from 'axios';
import { attachSessionTransport } from './sessionTransport';

const axiosInstance = attachSessionTransport(axios.create({
  baseURL: process.env.REACT_APP_API_BASE_URL,
  timeout: 10000,
  headers: { 'Content-Type': 'application/json' }
}));

export default axiosInstance;
export { axiosInstance };
