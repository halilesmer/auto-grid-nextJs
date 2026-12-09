# Formasyon kuralları: kısa açıklama

Formasyon kontrolü (1208-A4) sırasında toplanan notlar (1208-A7). İleride bir açıklama sayfası ve ipuçları bu listeden yazılacak. Sayılar `frontend_nextjs/src/lib/formation/params.ts` dosyasındaki değerlerdir.

## 1. Kural türleri ve sonuç

- **Zorunlu** kuralların hepsi tutarsa formasyon **geçerli**.
- Biri tutmazsa **geçersiz**. İstisna (AB=CD): D henüz beklenirken yalnız yapıyı kuran zorunlular (ABCD-01, 02, 04, 05, 06) ve dışlayan olaylar geçersiz yapar; öteki zorunlular D'yi bekler.
- Biri gri (ölçülemiyor) ise **oluşuyor**.
- **Takviye** kuralları yalnız sayaçtır, sonucu değiştirmez.
- **Dışlayan** olay olursa formasyon geçersiz.

## 2. Koşula bağlı tür

Bazı kurallar duruma göre takviye ya da zorunludur:

- ABCD-19: işlem trende karşıysa zorunlu.
- ABCD-20: RSI yoksa zorunlu.

## 3. Olay kuralı kalıcıdır

ABCD-22: bölgenin ötesinde bir mum bir kez kapandıysa kural ☑ kalır. Fiyat geri dönse de olay silinmez.

## 4. D ayağının sınırları

Oranlar CD / AB olarak okunur.

| Seviye | Anlamı |
|---|---|
| 0,95 AB | D'ye ulaşıldı |
| 1,0 | giriş |
| bölge ötesinde kapanış | geçersiz |
| 1,382 | stop (kapanışla) |
| stop + 1 ATR | acil stop (fitille) |
| 1,618 | oran bozuldu |

## 5. Zaman dilimleri

- Üst trend: D1 formasyonunda W1.
- Üst bölge: yalnız daha yüksek zaman dilimi. D1'de gri.
- Dönüş mumu: kendi zaman dilimi ve bir alt zaman dilimi (M15 → M5).

## 6. Manipülasyon fitili

Fitil gövdenin en az 2 katıysa manipülasyon fitili sayılır. Bu her zaman diliminde geçerlidir ve bölgenin kendi zaman diliminin mumuyla ölçülür. Fitil kesilir: bölge, mumun gövde kenarı ile komşu mumların gövde kenarı arasında çizilir. Trend çizgisi de o noktada komşu mumun fitil ucuna bağlanır.

## 7. Wave ve RSI

- Wave, EWO'dur: kapanış fiyatından SMA 5 − SMA 35.
- RSI ayrı bir göstergedir ve ayrı bir gerekçe sayılır.

## 8. ABCD-28: BC inversion

Kodda var: ABCD-28, takviye (yalnız sayaç; hüküm, giriş, stop ve hedef değişmez). D, 1,618 / 2,0 / 2,618 seviyelerinden birine yakınsa ☑ olur: D = C'den B yönüne k × |C − B|. "Yakın", ABCD-11 ile aynıdır: D'deki ATR(14) × 0,5. Seviyeler bir varsayımdır (Halil, 1208-A6.2.6).

Saf AB=CD'de D, BC'nin ters oranındadır (1 / r). r, C'nin AB'yi geri aldığı orandır.

| C | D (BC'nin katı) |
|---|---|
| %38,2 | 2,618 |
| %50 | 2,0 |
| %61,8 | 1,618 (Perfect AB=CD) |
