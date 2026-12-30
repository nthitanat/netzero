import React, { useState } from 'react';
import GoogleIcon from '../../../components/common/GoogleIcon/GoogleIcon';
import { formatPrice, productStock } from './reserveRules';
import styles from './LiffReserve.module.scss';

// Product and seller text render as text only. Without a photo, or when it fails, a plain tile shows.
export default function ProductSummary({ product }) {
  const [isBroken, setBroken] = useState(false);
  const stock = productStock(product);
  const community = product.community?.name_th || product.community?.name_en;
  return (
    <header className={styles.Product}>
      <div className={styles.Photo}>
        {product.thumbnail_url && !isBroken
          ? <img src={product.thumbnail_url} alt="" onError={() => setBroken(true)} />
          : <span aria-hidden="true"><GoogleIcon iconType="image" size="medium" /></span>}
      </div>
      <div className={styles.ProductText}>
        <h1>{product.title}</h1>
        {community && <p className={styles.Muted}>{community}</p>}
        <p>
          <strong>{product.price_on_request === true ? 'สอบถามราคา' : formatPrice(product.price)}</strong>
          {product.price_on_request !== true && product.unit_th && <span className={styles.Muted}>{` / ${product.unit_th}`}</span>}
          {stock > 0 && <span className={styles.Muted}>{` · คงเหลือ ${stock}`}</span>}
        </p>
      </div>
    </header>
  );
}
