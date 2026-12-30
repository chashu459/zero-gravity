import { App } from './app';
import './ui/styles.css';

const container = document.querySelector<HTMLElement>('#app');
if (!container) throw new Error('Missing #app container');

new App(container);
