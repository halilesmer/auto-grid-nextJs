class GridExecutionError(Exception):
    pass


class InvalidZoneConfigError(GridExecutionError):
    pass


class InvalidGridStepError(InvalidZoneConfigError):
    """Izgara adımı emir konamayacak kadar geçersiz (0, negatif, sayı değil, bir point'ten küçük)."""


class MaxPositionsExceededError(GridExecutionError):
    pass


class OrderValidationError(GridExecutionError):
    pass


class OrderPlacementError(GridExecutionError):
    pass


class MT5ConnectionError(GridExecutionError):
    pass