# Makefile for Telegram Chat ID Bot

.PHONY: help setup install build test lint clean dev start deploy-dev deploy-prod docker-build docker-run docker-stop health

# Default target
help:
	@echo "Available commands:"
	@echo "  setup        - Initial project setup"
	@echo "  install      - Install dependencies"
	@echo "  build        - Build the project"
	@echo "  test         - Run tests"
	@echo "  test-watch   - Run tests in watch mode"
	@echo "  test-coverage - Run tests with coverage"
	@echo "  lint         - Run linting"
	@echo "  lint-fix     - Fix linting issues"
	@echo "  clean        - Clean build artifacts"
	@echo "  dev          - Start development server"
	@echo "  start        - Start production server"
	@echo "  deploy-dev   - Deploy to development"
	@echo "  deploy-prod  - Deploy to production"
	@echo "  docker-build - Build Docker image"
	@echo "  docker-run   - Run Docker container"
	@echo "  docker-stop  - Stop Docker container"
	@echo "  health       - Run health check"

setup:
	@npm run setup

install:
	@npm ci

build:
	@npm run build

test:
	@npm run test

test-watch:
	@npm run test:watch

test-coverage:
	@npm run test:coverage

lint:
	@npm run lint

lint-fix:
	@npm run lint:fix

clean:
	@npm run clean

dev:
	@npm run dev

start:
	@npm run start

deploy-dev:
	@npm run deploy:dev

deploy-prod:
	@npm run deploy:prod

docker-build:
	@npm run docker:build

docker-run:
	@npm run docker:run

docker-stop:
	@npm run docker:stop

health:
	@npm run health
