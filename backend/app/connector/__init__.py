"""N Smart connector worker (D52). A separate process: it reads N Smart with
the central account and sends what it read to this system's API with an
``nsmart_sync`` export key. The web application never imports this package
and never calls N Smart."""
