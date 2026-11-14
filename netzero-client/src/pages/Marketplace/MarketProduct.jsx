import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ProductModal, ReserveDialog } from '../../components/market';
import { productsService } from '../../api/products';
import { marketProductId } from '../Login/returnTarget';
import styles from './Marketplace.module.scss';

export default function MarketProduct() {
  const { productId } = useParams();
  const id = marketProductId(productId);
  const navigate = useNavigate();
  const [loaded, setLoaded] = useState(null);
  const [reservationFor, setReservationFor] = useState(null);

  useEffect(() => {
    let current = true;
    if (id) {
      productsService.getProductById(id, { fresh: true }).then(response => {
        if (current) setLoaded({ id, product: Number(response.data?.id) === id ? response.data : null });
      }).catch(() => { if (current) setLoaded({ id, product: null }); });
    }
    return () => { current = false; };
  }, [id]);

  const result = loaded?.id === id ? loaded : null;
  const product = result?.product;
  const reserving = reservationFor === id;
  const returnTarget = '/market/' + id;
  return (
    <main className={styles.Container}>
      <Link to="/market">กลับไปตลาด</Link>
      {id && !result && <p role="status">กำลังโหลดสินค้า...</p>}
      {(!id || (result && !product)) && <p role="status">ไม่พบสินค้า</p>}
      {product && <>
        <ProductModal product={product} isOpen={!reserving} theme="market" actionLabel="จอง"
          onClose={() => navigate('/market')} onShowReserveDialog={() => {
            if (Number(product.stock_quantity) > 0) setReservationFor(id);
          }} />
        <ReserveDialog product={product} isOpen={reserving} theme="market"
          onClose={() => setReservationFor(null)}
          onShowLogin={() => navigate('/login?return=' + encodeURIComponent(returnTarget))}
          onReservationSuccess={() => navigate('/my-orders')} />
      </>}
    </main>
  );
}
