import pandas as pd

# pandas-ta durumu: None = henüz denenmedi, True/False = import sonucu (bir kez denenir)
_pandas_ta_ok = None


def _pandas_ta_available() -> bool:
    """pandas-ta'yı bir kez import etmeyi dener ve sonucu hatırlar.

    Sadece ImportError değil: Windows'ta VC++ Redistributable eksikse numba/llvmlite DLL'i
    yüklenemez ve import OSError fırlatır. WS akışı saniyede bir çağırdığı için başarısız
    import tekrar tekrar denenmez (worker yeniden başlayınca yeniden denenir).
    """
    global _pandas_ta_ok
    if _pandas_ta_ok is None:
        try:
            import pandas_ta  # noqa: F401  (df.ta accessor'ını kaydeder)
            _pandas_ta_ok = True
        except Exception as exc:
            _pandas_ta_ok = False
            print(f"[Indicators] pandas-ta kullanılamıyor ({type(exc).__name__}: {exc}), saf pandas ile hesaplanıyor")
    return _pandas_ta_ok


def calculate_rsi(df: pd.DataFrame, period: int = 14) -> pd.DataFrame:
    """Saf Pandas ile RSI Hesaplama. Sınır durumları MT5'in kendi RSI'ı gibi (MQL5/Indicators/Examples/RSI.mq5):
    ortalama kayıp 0 ise 100, kazanç da 0 ise (hiç hareket yok) 50."""
    delta = df['close'].diff()
    gain = (delta.where(delta > 0, 0)).fillna(0)
    loss = (-delta.where(delta < 0, 0)).fillna(0)

    avg_gain = gain.ewm(com=(period - 1), min_periods=period).mean()
    avg_loss = loss.ewm(com=(period - 1), min_periods=period).mean()

    rs = avg_gain / avg_loss
    rsi = 100 - (100 / (1 + rs))
    df['RSI_14'] = rsi.mask((avg_loss == 0) & (avg_gain > 0), 100.0).mask((avg_loss == 0) & (avg_gain == 0), 50.0)
    return df

def calculate_macd(df: pd.DataFrame, fast: int = 12, slow: int = 26, signal: int = 9) -> pd.DataFrame:
    """Saf Pandas ile MACD Hesaplama"""
    exp1 = df['close'].ewm(span=fast, adjust=False).mean()
    exp2 = df['close'].ewm(span=slow, adjust=False).mean()
    
    df['MACD_12_26_9'] = exp1 - exp2
    df['MACDs_12_26_9'] = df['MACD_12_26_9'].ewm(span=signal, adjust=False).mean()
    df['MACDh_12_26_9'] = df['MACD_12_26_9'] - df['MACDs_12_26_9']
    return df

def get_latest_indicators(df: pd.DataFrame) -> dict:
    """
    MT5'ten gelen OHLC DataFrame'i alır, indikatörleri hesaplar
    ve en son muma ait değerleri döndürür.
    """
    if df is None or df.empty or len(df) < 30:
        return {"rsi": 0.0, "macd": 0.0, "macd_signal": 0.0, "macd_hist": 0.0}
        
    ta_ok = False
    if _pandas_ta_available():
        # pandas-ta varsa kullanmayı dene
        try:
            df.ta.rsi(length=14, append=True)
            df.ta.macd(fast=12, slow=26, signal=9, append=True)
            ta_ok = True
        except Exception:
            # Hesaplama hatası (ör. pandas/numpy ile uyumsuz pandas-ta): aşağıdaki fallback
            pass

    if not ta_ok:
        # pandas-ta yoksa veya çalışmıyorsa kendi saf pandas fonksiyonlarımızı kullan
        df = calculate_rsi(df, 14)
        df = calculate_macd(df, 12, 26, 9)

    latest_row = df.iloc[-1]
    
    # Sütun adları pandas-ta veya bizim fallback'e göre değişebilir, güvenli çekim:
    rsi_val = latest_row.get('RSI_14', 0.0)
    macd_val = latest_row.get('MACD_12_26_9', 0.0)
    macd_sig = latest_row.get('MACDs_12_26_9', 0.0)
    macd_hist = latest_row.get('MACDh_12_26_9', 0.0)
    
    if pd.isna(rsi_val):
        # pandas-ta hareketsiz piyasada 0/0 = NaN verir; değer kendi kuralımızdan gelir
        rsi_val = calculate_rsi(df[['close']].copy(), 14)['RSI_14'].iloc[-1]

    # NaN temizliği
    return {
        "rsi": 0.0 if pd.isna(rsi_val) else float(rsi_val),
        "macd": 0.0 if pd.isna(macd_val) else float(macd_val),
        "macd_signal": 0.0 if pd.isna(macd_sig) else float(macd_sig),
        "macd_hist": 0.0 if pd.isna(macd_hist) else float(macd_hist)
    }
