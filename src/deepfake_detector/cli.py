"""Command line: open the app, analyse a file without it, or train a classifier."""

import argparse
import json
import sys
import threading
import webbrowser
from pathlib import Path

from .inference.classifier import ModelError, beats_guessing, load
from .vision.video import VideoError


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="deepfake-detector", description=__doc__)
    commands = parser.add_subparsers(dest="command")
    serve = commands.add_parser("serve", help="open the app in your browser (default)")
    serve.add_argument(
        "--host", default="127.0.0.1", help="only this computer can connect by default"
    )
    serve.add_argument("--port", type=int, default=8000)
    serve.add_argument("--no-browser", action="store_true")
    analyse = commands.add_parser("analyse", help="print the verdict on a video file")
    analyse.add_argument("video")
    analyse.add_argument("--json", action="store_true", help="print the full report")
    for command in (serve, analyse):
        command.add_argument("--model", help="trained model that decides in place of the rules")
    train = commands.add_parser("train", help="learn from labelled videos")
    train.add_argument(
        "list", type=Path, help="CSV file with the columns path, label (real or fake) and group"
    )
    train.add_argument(
        "--kind",
        default="logistic",
        help="logistic (default) suits small datasets, cnn needs many hundreds of videos",
    )
    train.add_argument("--out", type=Path, default=Path("models/pulse"), help="where to save it")
    train.add_argument("--start-from", type=Path, help="a trained cnn to fine-tune")
    args = parser.parse_args((sys.argv[1:] if argv is None else argv) or ["serve"])
    run = {"serve": _serve, "analyse": _analyse, "train": _train}[args.command]
    try:
        return run(args)
    except (VideoError, ModelError, OSError) as error:
        print(error, file=sys.stderr)
        return 1


def _serve(args) -> int:
    import uvicorn

    from .server.app import create_app

    app = create_app(_model(args.model))
    if not args.no_browser:
        threading.Timer(1.5, webbrowser.open, [f"http://localhost:{args.port}"]).start()
    uvicorn.run(app, host=args.host, port=args.port, ws_max_size=4 * 1024 * 1024)
    return 0


def _analyse(args) -> int:
    from .analysis import analyse_video

    *_, report = analyse_video(args.video, _model(args.model))
    if args.json:
        print(json.dumps(report))
        return 0
    print(f"{report['verdict'].capitalize()}. {report['summary']}")
    if report["model"]:
        share = 100 * report["model"]["balanced_accuracy"]
        print(f"  Decided by a model that was right for {share:.0f}% of people it had not seen.")
        print("  The checks below explain the signal but did not decide.")
    for row in report["evidence"]:
        side = "real" if row["vote"] > 0 else "deepfake"
        print(f"  {row['title']:<28}{row['value']:>7g} {row['unit']:<13} points to {side}")
    for issue in report["issues"]:
        print(f"  Note: {issue['message']}")
    return 0


def _train(args) -> int:
    try:
        from .training import train
    except ImportError:
        raise ModelError("Training needs extra packages: uv sync --extra train") from None

    train(args.list, args.out, args.kind, args.start_from)
    return 0


def _model(path: str | None):
    model = load(path) if path else None
    if model and not beats_guessing(model.info):
        raise ModelError(
            f"{path} was not clearly better than guessing on people it had not seen, so it can't"
            " decide. Leave out --model to use the built-in rules."
        )
    return model
