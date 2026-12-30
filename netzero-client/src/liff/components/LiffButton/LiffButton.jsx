import React from 'react';
import { Link } from 'react-router-dom';
import styles from './LiffButton.module.scss';

// variant: 'primary' (the one main action), 'outline', 'text' or 'danger'.
// `to` makes it a link to another LIFF page; otherwise it is a button.
export default function LiffButton({ variant = 'primary', to, type = 'button', children, ...rest }) {
  const className = `${styles.Button} ${styles[variant]}`;
  if (to) return <Link to={to} className={className} {...rest}>{children}</Link>;
  return <button type={type} className={className} {...rest}>{children}</button>;
}
