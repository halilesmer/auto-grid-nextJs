class GridExecutionError(Exception):
    pass


class InvalidZoneConfigError(GridExecutionError):
    pass


class InvalidGridStepError(InvalidZoneConfigError):
    """Izgara adımı emir konamayacak kadar geçersiz (0, negatif, sayı değil, bir point'ten küçük)."""


class MoneyDistanceUnknownError(InvalidGridStepError):
    """Para tutarından fiyat mesafesi hesaplanamıyor (tick değeri ve terminal kâr hesabı yok).
    Geçersiz adım gibi: bölge emir koymaz, neden bir kez loglanır (1227-A3.43)."""


class MaxPositionsExceededError(GridExecutionError):
    pass


class OrderValidationError(GridExecutionError):
    pass


class OrderPlacementError(GridExecutionError):
    pass


class MT5ConnectionError(GridExecutionError):
    pass