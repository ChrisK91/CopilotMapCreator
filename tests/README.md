# Testing

The app features end-to-end testing using playwright in `tests/e2e`. These tests can be expensive to run and create a lot of output, which result in high token costs. As an alternative `Vitest` should be used for unit-tests and utilities, they live in `tests/vitest`.

A pull request will run the full testing suite when you create a pull request. New tests might need adjustmend of the relevant GitHub action.