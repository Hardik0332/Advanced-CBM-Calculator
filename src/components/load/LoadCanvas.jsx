/**
 * LoadCanvas — the React side of `LoadScene`: creates it on demand, keeps it in step with
 * the plan, and says so plainly when the device cannot draw 3D.
 */
import { useEffect, useImperativeHandle, useRef, useState } from 'react';

const isDark = () => document.documentElement.classList.contains('dark');

const LoadCanvas = ({ ref, plan, contents, colors, step, highlighted, onPick, label }) => {
  const canvasRef = useRef(null);
  const sceneRef = useRef(null);
  const [status, setStatus] = useState('loading'); // 'loading' | 'ready' | 'unsupported'

  const pickRef = useRef(onPick);
  useEffect(() => {
    pickRef.current = onPick;
  });

  useEffect(() => {
    let scene = null;
    let gone = false;
    const canvas = canvasRef.current;
    const box = canvas.parentElement;
    const fit = () => scene?.resize(box.clientWidth, box.clientHeight);
    const observer = new ResizeObserver(fit);

    // three.js arrives here, not with the app.
    import('./LoadScene')
      .then(({ LoadScene }) => {
        if (gone) return;
        scene = new LoadScene(canvas, { dark: isDark(), onPick: (c) => pickRef.current?.(c) });
        sceneRef.current = scene;
        fit();
        observer.observe(box);
        setStatus('ready');
      })
      .catch(() => {
        if (!gone) setStatus('unsupported');
      });

    return () => {
      gone = true;
      observer.disconnect();
      scene?.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (status === 'ready') sceneRef.current?.show(plan.bin, contents, colors);
  }, [status, plan, contents, colors]);

  // After `show`, which draws everything: order of these effects matters.
  useEffect(() => {
    if (status === 'ready') sceneRef.current?.setStep(step);
  }, [status, step, contents]);

  useEffect(() => {
    if (status === 'ready') sceneRef.current?.highlight(highlighted);
  }, [status, highlighted, contents]);

  useImperativeHandle(ref, () => ({
    view: (name) => sceneRef.current?.view(name),
    picture: () => sceneRef.current?.picture(isDark() ? '#191714' : '#ffffff') ?? Promise.resolve(null),
  }));

  return (
    <div className="relative w-full h-full">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={label}
        className={`absolute inset-0 w-full h-full touch-none cursor-grab active:cursor-grabbing ${status === 'ready' ? '' : 'invisible'}`}
      />
      {status !== 'ready' && (
        <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-surface-500 dark:text-surface-300">
          {status === 'loading'
            ? 'Drawing the container…'
            : 'This device can’t show 3D. The loading steps and figures below are still correct.'}
        </p>
      )}
    </div>
  );
};

export default LoadCanvas;
