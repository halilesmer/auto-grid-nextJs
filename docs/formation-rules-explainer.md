# Formasyon kuralları: kısa açıklama

Formasyon kontrolü (1208-A4) sırasında toplanan notlar (1208-A7). İleride bir açıklama sayfası ve ipuçları bu listeden yazılacak. Sayılar `frontend_nextjs/src/lib/formation/params.ts` dosyasındaki değerlerdir.

## 1. Kural türleri ve sonuç

Kod kaynağı: her `*Checks.ts` dosyasındaki `causesInvalid` ve `settle.ts` (1212-B5.1, Halil 2026-12-13: açıklama kodu anlatır).

- **Zorunlu** kuralların hepsi tutarsa ve dışlama yoksa formasyon **geçerli**.
- Yapıyı kuran bir zorunlu tutmazsa **geçersiz**.
- Bir olayı bekleyen zorunlu (bitiş noktası, dokunuş, kırılım, sinyal) tutmazsa **oluşuyor**. Bu her formasyonda vardır, yalnız AB=CD'de değil. Örnekler: AB=CD'de D beklenirken yalnız ABCD-01, 02, 04, 05, 06 ve dışlamalar geçersiz yapar; Gartley'de GAR-05, Bat'ta BAT-07, Cypher'da CYP-07, çift tepe/dipte CDT-05 ve sinyal, trend devamında TDF-04, Libra'da LIB-04 ve LIB-12, omuz-baş-omuzda OBO-11 ve OBO-12 beklenir.
- Bir zorunlu gri (ölçülemiyor) ise **oluşuyor**. Üç istisna (`exemptFor`): "bu varyant için geçerli değil" satırları sayılmaz; Bat'ta BAT-02 tuttuysa BAT-01 gri sonucu tutmaz; çift tepe/dipte CDT-13 tuttuysa CDT-12 gri sonucu tutmaz.
- **Takviye** kuralları sonucu değiştirmez. Ama AB=CD'de işlem değerlerini değiştirebilir: D'de Wave sapması ya da harmonik D varsa hedef Fibonacci'si C'den değil A'dan çizilir; sapmada üçüncü hedef (0,786) eklenir, harmonik D'de büyük hedef gelir.
- **Dışlayan** olay olursa formasyon geçersiz.
- **Veto satırı** (SIG-15, SIG-16: "Son iki tepede/dipte Wave uyumsuzluğu → alış/satış yok") trend devamı, omuz-baş-omuz, çift tepe/dip ve Libra'da dışlama grubunda durur ama sonucu değiştirmez; satırda "veto" işareti, işlem bloğunda uyarı çıkar.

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
| bölge ötesinde kapanış | geçersiz (Uzayan AB=CD kapalıyken, varsayılan); Uzayan AB=CD açıkken D hedefi 1,382'ye, sonra 1,618'e uzar |
| stop | hedef Fibonacci'sinin girişten 0,382 ötesi (kapanışla); Fibonacci C'den çizilince ≈ 1,382, A'dan çizilince daha uzak |
| stop + 1 ATR | acil stop (fitille) |
| 1,618 | oran bozuldu (Uzayan AB=CD kapalıyken); Uzayan AB=CD açıkken 1,618 bölgesinin ötesinde kapanış adayı geçersiz yapar |

Uzayan AB=CD (ayar, `abcdStaged`, PR 816 ve 817): açıkken bölge ötesindeki kapanış adayı geçersiz yapmaz; D hedefi 1,0 → 1,382 → 1,618 uzar ve ABCD-30 satırı adımı gösterir. Seviyede işlem açıldıysa uzama durur. "Elenen aday da uzasın" ayarı: A (varsayılan) Seviye 1'de başka bir kuralla elenen aday da uzar; B uzamaz. 1,618'de işlemi olmayan aday fitille düşmez; son basamakta bölgenin ötesinde kapanışla (ABCD-22) geçersiz olur (1212-A42.1 = B, Halil 2026-12-13; kod değişikliği A8 P8). Ayar kapalıyken ve bitmiş işlemdeki oran kuralında değişiklik yok.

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
