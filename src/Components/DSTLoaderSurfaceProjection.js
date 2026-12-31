/**
 * DST embroidery loader with optional surface projection.
 *
 * Original DST decoding and planar quad construction are based on:
 * https://github.com/manthrax/dst-format (MIT).
 *
 */

import {
	DoubleSide,
	LinearFilter,
	LinearMipmapLinearFilter,
	MathUtils,
	Raycaster,
	RGBAFormat,
	Vector3,
	Object3D,
	BufferAttribute,
	MeshStandardMaterial,
	LineBasicMaterial,
	Box3,
	OrthographicCamera,
	WebGLRenderTarget,
	Line,
	Vector2,
	Float32BufferAttribute,
	Euler,
	Color,
	Matrix3,
	BufferGeometry,
	DefaultLoadingManager,
	Mesh
} from "three";

import {
    computeBoundsTree,
    disposeBoundsTree,
    acceleratedRaycast
} from "three-mesh-bvh";

// --------------------------------------------------
// BVH registration
// --------------------------------------------------

if (!BufferGeometry.prototype.computeBoundsTree) {
    BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
}

if (!BufferGeometry.prototype.disposeBoundsTree) {
    BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
}

Mesh.prototype.raycast = acceleratedRaycast;


// --------------------------------------------------
// Dynamic typed-array buffer
// --------------------------------------------------

class DynamicBuffer {

    constructor(capacity = 4096) {

        this.capacity = capacity;

        this.positions = new Float32Array(capacity * 3);
        this.colors = new Float32Array(capacity * 3);
        this.normals = new Float32Array(capacity * 3);
        this.uvs = new Float32Array(capacity * 2);

        this.indices = new Uint32Array(capacity * 6);

        this.vertexCount = 0;
        this.indexCount = 0;

    }

    ensure(vertices, indices) {

        const requiredVertices = this.vertexCount + vertices;
        const requiredIndices = this.indexCount + indices;

        if (requiredVertices > this.positions.length / 3) {

            let capacity = this.positions.length / 3;

            while (capacity < requiredVertices) {
                capacity *= 2;
            }

            const grow = (old, multiplier) => {

                const next = new Float32Array(capacity * multiplier);
                next.set(old);

                return next;

            };

            this.positions = grow(this.positions, 3);
            this.colors = grow(this.colors, 3);
            this.normals = grow(this.normals, 3);
            this.uvs = grow(this.uvs, 2);

        }

        if (requiredIndices > this.indices.length) {

            let capacity = this.indices.length;

            while (capacity < requiredIndices) {
                capacity *= 2;
            }

            const next = new Uint32Array(capacity);
            next.set(this.indices);

            this.indices = next;

        }

    }

}


// --------------------------------------------------
// DST Loader
// --------------------------------------------------

class DSTLoaderSurfaceProjection {

    constructor(manager) {

        this.manager = manager || DefaultLoadingManager;

        this._raycaster = new Raycaster();
        this._raycaster.firstHitOnly = true;

        this._normalMatrix = new Matrix3();

        this._origin = new Vector3();
        this._direction = new Vector3();
        this._projectorNormal = new Vector3();

        this._normal = new Vector3();

        this._worldA = new Vector3();
        this._worldB = new Vector3();

        this._midpoint = new Vector3();

        this._hits = [];

        this._tempA = new Vector3();
        this._tempB = new Vector3();
        this._tempC = new Vector3();

    }


    // --------------------------------------------------
    // DST decoding
    // --------------------------------------------------

    decodeCoordinate(byte1, byte2, byte3) {

        const cmd = byte1 | (byte2 << 8) | (byte3 << 16);

        let x = 0;
        let y = 0;

        const bit = n => cmd & (1 << n);

        if (bit(23)) y += 1;
        if (bit(22)) y -= 1;
        if (bit(21)) y += 9;
        if (bit(20)) y -= 9;

        if (bit(19)) x -= 9;
        if (bit(18)) x += 9;
        if (bit(17)) x -= 1;
        if (bit(16)) x += 1;

        if (bit(15)) y += 3;
        if (bit(14)) y -= 3;
        if (bit(13)) y += 27;
        if (bit(12)) y -= 27;

        if (bit(11)) x -= 27;
        if (bit(10)) x += 27;
        if (bit(9)) x -= 3;
        if (bit(8)) x += 3;

        if (bit(5)) y += 81;
        if (bit(4)) y -= 81;

        if (bit(3)) x -= 81;
        if (bit(2)) x += 81;

        return {
            x,
            y,
            jump: !!bit(7),
            cstop: !!bit(6)
        };

    }


    async loadBinaryData(url) {

        const response = await fetch(url);

        if (!response.ok) {
            throw new Error(
                `DSTLoader: HTTP ${response.status} loading ${url}`
            );
        }

        return response.arrayBuffer();

    }


    // --------------------------------------------------
    // Palette utilities
    // --------------------------------------------------

    createPalette(paletteInput, colorCount = 0) {

        const palette = Array.isArray(paletteInput)
            ? paletteInput.slice()
            : [];

        while (palette.length < colorCount + 1) {

            const random = new Vector3(
                Math.random(),
                Math.random(),
                Math.random()
            ).normalize();

            palette.push(
                `#${new Color(
                    random.x,
                    random.y,
                    random.z
                ).getHexString()}`
            );

        }

        if (!palette.length) {
            palette.push("#202020");
        }

        return palette;

    }


    createPaletteColors(palette) {

        const colors = new Array(palette.length);

        for (let i = 0; i < palette.length; i++) {
            colors[i] = new Color(palette[i]);
        }

        return colors;

    }


    // --------------------------------------------------
    // DST parsing
    // --------------------------------------------------

    parseDST(buffer, paletteInput) {

        const view = new DataView(buffer);

        const header = String.fromCharCode(
            ...new Uint8Array(
                buffer,
                0,
                Math.min(512, buffer.byteLength)
            )
        );

        const colorOffset = header.indexOf("CO:");

        const colorCount = colorOffset >= 0
            ? parseInt(header.slice(colorOffset + 3, colorOffset + 7), 10) || 0
            : 0;

        const palette = this.createPalette(
            paletteInput,
            colorCount
        );

        const colors = this.createPaletteColors(palette);

        const stitches = [];

        let x = 0;
        let y = 0;

        let colorIndex = 0;
        let wasJumpOrStop = false;

        for (let i = 512; i + 2 < view.byteLength; i += 3) {

            const b1 = view.getUint8(i);
            const b2 = view.getUint8(i + 1);
            const b3 = view.getUint8(i + 2);

            if (b1 === 0 && b2 === 0 && b3 === 0xf3) {
                break;
            }

            const decoded = this.decodeCoordinate(b3, b2, b1);

            const x0 = x;
            const y0 = y;

            x += decoded.x;
            y += decoded.y;

            if (decoded.cstop) {
                colorIndex++;
            }

            const color = colors[colorIndex % colors.length];

            stitches.push({

                x0,
                y0,

                x1: x,
                y1: y,

                jump: wasJumpOrStop,

                color: color.clone(),

                commandJump: decoded.jump,
                commandColorStop: decoded.cstop

            });

            wasJumpOrStop = decoded.jump || decoded.cstop;

        }

        return {
            stitches,
            palette,
            header,
            colorCount
        };

    }


    // --------------------------------------------------
    // Update stitch colours without reparsing DST
    // --------------------------------------------------

    applyPaletteToStitches(stitches, paletteColors) {

        const paletteLength = paletteColors.length;

        let colorIndex = 0;

        for (let i = 0; i < stitches.length; i++) {

            const stitch = stitches[i];

            if (stitch.commandColorStop) {
                colorIndex++;
            }

            stitch.color.copy(
                paletteColors[colorIndex % paletteLength]
            );

        }

    }


    // --------------------------------------------------
    // Update geometry colours without rebuilding geometry
    // --------------------------------------------------

    updateGeometryColors(geometry, stitches) {

        const colorAttribute = geometry.getAttribute("color");

        if (!colorAttribute) return;

        const colors = colorAttribute.array;

        const vertexEnds = geometry.userData.stitchVertexEnds;

        if (!vertexEnds) return;

        let firstVertex = 0;

        for (let i = 0; i < stitches.length; i++) {

            const stitch = stitches[i];

            const lastVertex = vertexEnds[i];

            const r = stitch.color.r;
            const g = stitch.color.g;
            const b = stitch.color.b;

            for (
                let vertex = firstVertex;
                vertex < lastVertex;
                vertex++
            ) {

                const offset = vertex * 3;

                colors[offset] = r;
                colors[offset + 1] = g;
                colors[offset + 2] = b;

            }

            firstVertex = lastVertex;

        }

        colorAttribute.needsUpdate = true;

    }


    // --------------------------------------------------
    // Projector
    // --------------------------------------------------

    makeProjector(options) {

        const p = options.projection || {};

        const object = new Object3D();

        object.position.copy(
            p.position || new Vector3()
        );

        object.rotation.copy(
            p.orientation || new Euler()
        );

        object.scale.copy(
            p.projectorScale || new Vector3(1, 1, 1)
        );

        object.updateMatrix();
        object.updateMatrixWorld(true);

        return {

            object,

            size: (
                p.size || new Vector3(1, 1, 1)
            ).clone()

        };

    }


    // --------------------------------------------------
    // Prepare target BVH
    // --------------------------------------------------

    prepareProjectionTargets(targets, recursive = true) {

        const prepared = new Set();

        for (const target of targets) {

            if (!target?.isMesh) continue;

            target.updateWorldMatrix(true, recursive);

            const prepareMesh = mesh => {

                if (!mesh.isMesh || !mesh.geometry) return;

                const geometry = mesh.geometry;

                if (prepared.has(geometry)) return;

                prepared.add(geometry);

                if (!geometry.boundsTree) {
                    geometry.computeBoundsTree();
                }

            };

            if (recursive) {
                target.traverse(prepareMesh);
            } else {
                prepareMesh(target);
            }

        }

    }


    // --------------------------------------------------
    // Surface projection
    // --------------------------------------------------

    projectPoint(x, y, projector, targets, projection) {

        const size = projector.size;
        const matrix = projector.object.matrixWorld;

        const origin = this._origin;
        const direction = this._direction;
        const projectorNormal = this._projectorNormal;

        origin.set(
            x,
            y,
            Math.abs(size.z) * 0.5
        ).applyMatrix4(matrix);

        direction
            .set(0, 0, -1)
            .transformDirection(matrix);

        projectorNormal
            .set(0, 0, 1)
            .transformDirection(matrix);

        this._raycaster.set(origin, direction);

        this._raycaster.near = 0;
        this._raycaster.far = Math.abs(size.z);

        const side = projection.side || "front";

        const maxAngle = MathUtils.clamp(
            projection.maxAngle ?? 80,
            0,
            180
        );

        const minFacing = Math.cos(
            MathUtils.degToRad(maxAngle)
        );

        let nearestPoint = null;
        let nearestNormal = null;

        let nearestDistance = Infinity;

        const hits = this._hits;

        for (const target of targets) {

            if (!target?.isMesh || !target.geometry) continue;

            hits.length = 0;

            this._raycaster.intersectObject(
                target,
                projection.recursive !== false,
                hits
            );

            for (let i = 0; i < hits.length; i++) {

                const hit = hits[i];

                if (!hit.face) continue;
                if (hit.distance >= nearestDistance) continue;

                const normal = this._normal;

                normal.copy(hit.face.normal);

                this._normalMatrix.getNormalMatrix(
                    hit.object.matrixWorld
                );

                normal.applyMatrix3(
                    this._normalMatrix
                ).normalize();

                const facing = normal.dot(projectorNormal);

                if (side === "front" && facing < minFacing) {
                    continue;
                }

                if (side === "back" && facing > -minFacing) {
                    continue;
                }

                if (
                    side !== "front" &&
                    side !== "back" &&
                    side !== "both" &&
                    side !== "double"
                ) {

                    throw new Error(
                        `DSTLoader: Invalid projection side "${side}".`
                    );

                }

                nearestDistance = hit.distance;

                nearestPoint = hit.point.clone();
                nearestNormal = normal.clone();

                if (nearestNormal.dot(projectorNormal) < 0) {
                    nearestNormal.negate();
                }

            }

        }

        if (!nearestPoint) return null;

        nearestPoint.addScaledVector(
            nearestNormal,
            projection.normalOffset ?? 0.005
        );

        return {
            point: nearestPoint,
            normal: nearestNormal
        };

    }


    // --------------------------------------------------
    // XY clipping
    // --------------------------------------------------

    clipSegmentXY(a, b, halfX, halfY) {

        const dx = b.x - a.x;
        const dy = b.y - a.y;

        let t0 = 0;
        let t1 = 1;

        const p = [-dx, dx, -dy, dy];

        const q = [
            a.x + halfX,
            halfX - a.x,
            a.y + halfY,
            halfY - a.y
        ];

        for (let i = 0; i < 4; i++) {

            if (Math.abs(p[i]) < 1e-12) {

                if (q[i] < 0) return null;

            } else {

                const r = q[i] / p[i];

                if (p[i] < 0) {

                    if (r > t1) return null;
                    if (r > t0) t0 = r;

                } else {

                    if (r < t0) return null;
                    if (r < t1) t1 = r;

                }

            }

        }

        return {

            a: {
                x: a.x + dx * t0,
                y: a.y + dy * t0
            },

            b: {
                x: a.x + dx * t1,
                y: a.y + dy * t1
            }

        };

    }


    // --------------------------------------------------
    // Append projected thread quad
    // --------------------------------------------------

    _appendQuad(
        buffers,
        a,
        b,
        color,
        thickness,
        designScale,
        uvOffset
    ) {

        const tangent = this._tempA
            .copy(b.point)
            .sub(a.point);

        const length = tangent.length();

        if (length < 1e-8) return;

        tangent.multiplyScalar(1 / length);

        const sideA = this._tempB
            .crossVectors(a.normal, tangent);

        const sideB = this._tempC
            .crossVectors(b.normal, tangent);

        if (
            sideA.lengthSq() < 1e-12 ||
            sideB.lengthSq() < 1e-12
        ) {
            return;
        }

        sideA.normalize();
        sideB.normalize();

        if (sideA.dot(sideB) < 0) {
            sideB.negate();
        }

        const halfWidth = thickness * designScale;

        buffers.ensure(4, 6);

        const vertex = buffers.vertexCount;
        const offset = vertex * 3;

        const positions = buffers.positions;

        positions[offset] = a.point.x + sideA.x * halfWidth;
        positions[offset + 1] = a.point.y + sideA.y * halfWidth;
        positions[offset + 2] = a.point.z + sideA.z * halfWidth;

        positions[offset + 3] = a.point.x - sideA.x * halfWidth;
        positions[offset + 4] = a.point.y - sideA.y * halfWidth;
        positions[offset + 5] = a.point.z - sideA.z * halfWidth;

        positions[offset + 6] = b.point.x - sideB.x * halfWidth;
        positions[offset + 7] = b.point.y - sideB.y * halfWidth;
        positions[offset + 8] = b.point.z - sideB.z * halfWidth;

        positions[offset + 9] = b.point.x + sideB.x * halfWidth;
        positions[offset + 10] = b.point.y + sideB.y * halfWidth;
        positions[offset + 11] = b.point.z + sideB.z * halfWidth;

        const normals = buffers.normals;
        const colors = buffers.colors;

        for (let i = 0; i < 2; i++) {

            const j = offset + i * 3;

            normals[j] = a.normal.x;
            normals[j + 1] = a.normal.y;
            normals[j + 2] = a.normal.z;

        }

        for (let i = 2; i < 4; i++) {

            const j = offset + i * 3;

            normals[j] = b.normal.x;
            normals[j + 1] = b.normal.y;
            normals[j + 2] = b.normal.z;

        }

        for (let i = 0; i < 4; i++) {

            const j = offset + i * 3;

            colors[j] = color.r;
            colors[j + 1] = color.g;
            colors[j + 2] = color.b;

        }

        const uvLength = length / Math.max(
            80 * designScale,
            1e-6
        );

        const uv = vertex * 2;

        buffers.uvs[uv] = 0;
        buffers.uvs[uv + 1] = uvOffset;

        buffers.uvs[uv + 2] = 1;
        buffers.uvs[uv + 3] = uvOffset;

        buffers.uvs[uv + 4] = 1;
        buffers.uvs[uv + 5] = uvLength + uvOffset;

        buffers.uvs[uv + 6] = 0;
        buffers.uvs[uv + 7] = uvLength + uvOffset;

        const index = buffers.indexCount;
        const indices = buffers.indices;

        indices[index] = vertex;
        indices[index + 1] = vertex + 1;
        indices[index + 2] = vertex + 2;

        indices[index + 3] = vertex + 2;
        indices[index + 4] = vertex + 3;
        indices[index + 5] = vertex;

        buffers.vertexCount += 4;
        buffers.indexCount += 6;

    }


    // --------------------------------------------------
    // Geometry creation
    // --------------------------------------------------

    _makeGeometry(buffers) {

        const geometry = new BufferGeometry();

        geometry.setAttribute(
            "position",
            new BufferAttribute(
                buffers.positions.subarray(0, buffers.vertexCount * 3),
                3
            )
        );

        geometry.setAttribute(
            "color",
            new BufferAttribute(
                buffers.colors.subarray(0, buffers.vertexCount * 3),
                3
            )
        );

        geometry.setAttribute(
            "normal",
            new BufferAttribute(
                buffers.normals.subarray(0, buffers.vertexCount * 3),
                3
            )
        );

        geometry.setAttribute(
            "uv",
            new BufferAttribute(
                buffers.uvs.subarray(0, buffers.vertexCount * 2),
                2
            )
        );

        geometry.setIndex(
            new BufferAttribute(
                buffers.indices.subarray(0, buffers.indexCount),
                1
            )
        );

        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();

        return geometry;

    }


    // --------------------------------------------------
    // Adaptive projected sampling
    // --------------------------------------------------

    buildProjectedGeometry(stitches, options, projector, targets) {

        const projection = options.projection;
        const size = projector.size;

        const halfX = Math.abs(size.x) * 0.5;
        const halfY = Math.abs(size.y) * 0.5;

        const margin = MathUtils.clamp(
            projection.margin ?? 0.05,
            0,
            0.49
        );

        const bounds = {
            minX: Infinity,
            minY: Infinity,
            maxX: -Infinity,
            maxY: -Infinity
        };

        for (const stitch of stitches) {

            bounds.minX = Math.min(
                bounds.minX,
                stitch.x0,
                stitch.x1
            );

            bounds.minY = Math.min(
                bounds.minY,
                stitch.y0,
                stitch.y1
            );

            bounds.maxX = Math.max(
                bounds.maxX,
                stitch.x0,
                stitch.x1
            );

            bounds.maxY = Math.max(
                bounds.maxY,
                stitch.y0,
                stitch.y1
            );

        }

        if (!stitches.length) {
            bounds.minX = bounds.minY = 0;
            bounds.maxX = bounds.maxY = 1;
        }

        const designWidth = Math.max(
            bounds.maxX - bounds.minX,
            1
        );

        const designHeight = Math.max(
            bounds.maxY - bounds.minY,
            1
        );

        const centerX = (bounds.minX + bounds.maxX) * 0.5;
        const centerY = (bounds.minY + bounds.maxY) * 0.5;

        const availableWidth = size.x * (1 - margin * 2);
        const availableHeight = size.y * (1 - margin * 2);

        const fitScale = Math.min(
            availableWidth / designWidth,
            availableHeight / designHeight
        );

        const designScale = projection.fitToSize === false
            ? (
                projection.designScale ??
                options.designScale ??
                0.01
            )
            : fitScale;

        const maxSegmentLength = Math.max(
            projection.maxSegmentLength ?? 0.04,
            0.0001
        );

        const adaptive = projection.adaptiveSampling !== false;

        const maxNormalAngle = MathUtils.degToRad(
            projection.maxNormalAngle ?? 8
        );

        const curvatureTolerance =
            projection.curvatureTolerance ?? 0.002;

        const maxSubdivisions = MathUtils.clamp(
            projection.maxSubdivisions ?? 2,
            0,
            8
        );

        const buffers = new DynamicBuffer(
            Math.max(stitches.length * 4, 4096)
        );

        const stitchIndexEnds = [];
        const stitchVertexEnds = [];

        const matrix = projector.object.matrixWorld;

        const toProjectorSpace = (x, y) => ({
            x: (x - centerX) * designScale,
            y: (y - centerY) * designScale
        });

        // Iterative subdivision avoids recursive call-stack growth.
        const appendAdaptive = (
            start,
            end,
            startProjection,
            endProjection,
            color,
            thickness,
            uvOffset
        ) => {

            const stack = [{
                a: start,
                b: end,
                pa: startProjection,
                pb: endProjection,
                depth: 0
            }];

            while (stack.length) {

                const segment = stack.pop();

                const a = segment.a;
                const b = segment.b;

                const pa = segment.pa;
                const pb = segment.pb;

                const depth = segment.depth;

                if (!pa || !pb) continue;

                if (!adaptive || depth >= maxSubdivisions) {

                    this._appendQuad(
                        buffers,
                        pa,
                        pb,
                        color,
                        thickness,
                        designScale,
                        uvOffset
                    );

                    continue;

                }

                const mx = (a.x + b.x) * 0.5;
                const my = (a.y + b.y) * 0.5;

                const middle = this.projectPoint(
                    mx,
                    my,
                    projector,
                    targets,
                    projection
                );

                if (!middle) continue;

                const chordMidpoint = this._midpoint
                    .copy(pa.point)
                    .add(pb.point)
                    .multiplyScalar(0.5);

                const deviation = middle.point.distanceTo(
                    chordMidpoint
                );

                const normalDot = MathUtils.clamp(
                    pa.normal.dot(pb.normal),
                    -1,
                    1
                );

                const normalAngle = Math.acos(normalDot);

                const split =
                    deviation > curvatureTolerance ||
                    normalAngle > maxNormalAngle;

                if (split) {

                    // Push right first so the left segment is processed first.
                    stack.push({

                        a: { x: mx, y: my },
                        b,
                        pa: middle,
                        pb,
                        depth: depth + 1

                    });

                    stack.push({

                        a,
                        b: { x: mx, y: my },
                        pa,
                        pb: middle,
                        depth: depth + 1

                    });

                } else {

                    this._appendQuad(
                        buffers,
                        pa,
                        pb,
                        color,
                        thickness,
                        designScale,
                        uvOffset
                    );

                }

            }

        };

        // --------------------------------------------------
        // Process stitches
        // --------------------------------------------------

        for (const stitch of stitches) {

            const a = toProjectorSpace(
                stitch.x0,
                stitch.y0
            );

            const b = toProjectorSpace(
                stitch.x1,
                stitch.y1
            );

            const clipped = projection.clip === false
                ? { a, b }
                : this.clipSegmentXY(
                    a,
                    b,
                    halfX,
                    halfY
                );

            if (clipped) {

                const dx = clipped.b.x - clipped.a.x;
                const dy = clipped.b.y - clipped.a.y;

                const localLength = Math.hypot(dx, dy);

                if (localLength > 1e-8) {

                    this._worldA.set(
                        clipped.a.x,
                        clipped.a.y,
                        0
                    ).applyMatrix4(matrix);

                    this._worldB.set(
                        clipped.b.x,
                        clipped.b.y,
                        0
                    ).applyMatrix4(matrix);

                    const worldLength = this._worldA.distanceTo(
                        this._worldB
                    );

                    const segments = Math.max(
                        1,
                        Math.ceil(worldLength / maxSegmentLength)
                    );

                    const thickness = stitch.jump
                        ? options.jumpThreadThickness
                        : options.threadThickness;

                    const uvOffset = Math.random() * 0.5;

                    let previous = null;
                    let previousPosition = null;

                    for (let i = 0; i <= segments; i++) {

                        const t = i / segments;

                        const currentPosition = {
                            x: clipped.a.x + dx * t,
                            y: clipped.a.y + dy * t
                        };

                        const current = this.projectPoint(
                            currentPosition.x,
                            currentPosition.y,
                            projector,
                            targets,
                            projection
                        );

                        if (!current) {

                            previous = null;
                            previousPosition = null;

                            continue;

                        }

                        if (previous) {

                            appendAdaptive(
                                previousPosition,
                                currentPosition,
                                previous,
                                current,
                                stitch.color,
                                thickness,
                                uvOffset
                            );

                        }

                        previous = current;
                        previousPosition = currentPosition;

                    }

                }

            }

            stitchIndexEnds.push(buffers.indexCount);
            stitchVertexEnds.push(buffers.vertexCount);

        }

        const geometry = this._makeGeometry(buffers);

        geometry.userData.stitchIndexEnds = stitchIndexEnds;
        geometry.userData.stitchVertexEnds = stitchVertexEnds;
        geometry.userData.stitchCount = stitches.length;
        geometry.userData.designBounds = bounds;
        geometry.userData.designScale = designScale;
        geometry.userData.projectorSize = size.clone();
        geometry.userData.projected = true;

        return geometry;

    }


    // --------------------------------------------------
    // Original planar quad geometry
    // --------------------------------------------------

    buildPlanarGeometry(stitches, options) {

        const positions = [];
        const colors = [];
        const normals = [];
        const uvs = [];
        const indices = [];

        const stitchIndexEnds = [];
        const stitchVertexEnds = [];

        const scale = options.designScale ?? 0.01;

        let vertexCount = 0;
        let indexCount = 0;

        for (const stitch of stitches) {

            const dx = (stitch.x1 - stitch.x0) * scale;
            const dy = (stitch.y1 - stitch.y0) * scale;

            const length = Math.hypot(dx, dy);

            if (length > 1e-9) {

                const thickness = stitch.jump
                    ? options.jumpThreadThickness
                    : options.threadThickness;

                const nx = (-dy / length) * thickness * scale;
                const ny = (dx / length) * thickness * scale;

                const x0 = stitch.x0 * scale;
                const y0 = stitch.y0 * scale;

                const x1 = stitch.x1 * scale;
                const y1 = stitch.y1 * scale;

                positions.push(

                    x0 + nx, y0 + ny, 0,
                    x0 - nx, y0 - ny, 0,

                    x1 - nx, y1 - ny, 0,
                    x1 + nx, y1 + ny, 0

                );

                const vy = Math.random() * 0.5;

                const uvLength = length / Math.max(
                    80 * scale,
                    1e-6
                );

                uvs.push(
                    0, vy,
                    1, vy,
                    1, uvLength + vy,
                    0, uvLength + vy
                );

                for (let i = 0; i < 4; i++) {

                    colors.push(
                        stitch.color.r,
                        stitch.color.g,
                        stitch.color.b
                    );

                    normals.push(0, 0, 1);

                }

                indices.push(
                    vertexCount,
                    vertexCount + 1,
                    vertexCount + 2,

                    vertexCount + 2,
                    vertexCount + 3,
                    vertexCount
                );

                vertexCount += 4;
                indexCount += 6;

            }

            stitchIndexEnds.push(indexCount);
            stitchVertexEnds.push(vertexCount);

        }

        const geometry = new BufferGeometry();

        geometry.setAttribute(
            "position",
            new Float32BufferAttribute(positions, 3)
        );

        geometry.setAttribute(
            "color",
            new Float32BufferAttribute(colors, 3)
        );

        geometry.setAttribute(
            "normal",
            new Float32BufferAttribute(normals, 3)
        );

        geometry.setAttribute(
            "uv",
            new Float32BufferAttribute(uvs, 2)
        );

        geometry.setIndex(indices);

        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();

        geometry.userData.stitchIndexEnds = stitchIndexEnds;
        geometry.userData.stitchVertexEnds = stitchVertexEnds;
        geometry.userData.stitchCount = stitches.length;

        return geometry;

    }


    // --------------------------------------------------
    // Original line geometry
    // --------------------------------------------------

    buildLineGeometry(stitches, options) {

        const positions = [];
        const colors = [];

        const stitchVertexEnds = [];

        const scale = options.designScale ?? 0.01;

        let vertexCount = 0;

        for (const stitch of stitches) {

            positions.push(

                stitch.x0 * scale,
                stitch.y0 * scale,
                0,

                stitch.x1 * scale,
                stitch.y1 * scale,
                0

            );

            colors.push(

                stitch.color.r,
                stitch.color.g,
                stitch.color.b,

                stitch.color.r,
                stitch.color.g,
                stitch.color.b

            );

            vertexCount += 2;

            stitchVertexEnds.push(vertexCount);

        }

        const geometry = new BufferGeometry();

        geometry.setAttribute(
            "position",
            new Float32BufferAttribute(positions, 3)
        );

        geometry.setAttribute(
            "color",
            new Float32BufferAttribute(colors, 3)
        );

        geometry.userData.stitchVertexEnds = stitchVertexEnds;
        geometry.userData.stitchCount = stitches.length;

        return geometry;

    }


    // --------------------------------------------------
    // Load
    // --------------------------------------------------

    async loadAsync(url, options = {}) {

        return new Promise((resolve, reject) => {

            this.load(url, resolve, options, reject);

        });

    }


    load(url, onLoad, options = {}, onError) {

        this.loadBinaryData(url)

            .then(buffer => {

                const settings = {

                    quads: true,

                    threadThickness: 2,

                    jumpThreadThickness: 0.01,

                    designScale: 0.01,

                    palette: undefined,

                    ...options

                };

                const parsed = this.parseDST(
                    buffer,
                    settings.palette
                );

                settings.palette = parsed.palette;

                const hasProjection = !!settings.projection?.target;

                if (hasProjection && !settings.quads) {
                    settings.quads = true;
                }

                const targets = hasProjection

                    ? (
                        Array.isArray(settings.projection.target)
                            ? settings.projection.target
                            : [settings.projection.target]
                    )

                    : [];

                const projector = hasProjection
                    ? this.makeProjector(settings)
                    : null;

                const updateTargets = () => {

                    if (!hasProjection) return;

                    this.prepareProjectionTargets(
                        targets,
                        settings.projection.recursive !== false
                    );

                    projector.object.updateMatrixWorld(true);

                };

                const generate = () => {

                    if (hasProjection) {

                        updateTargets();

                        return this.buildProjectedGeometry(
                            parsed.stitches,
                            settings,
                            projector,
                            targets
                        );

                    }

                    return settings.quads

                        ? this.buildPlanarGeometry(
                            parsed.stitches,
                            settings
                        )

                        : this.buildLineGeometry(
                            parsed.stitches,
                            settings
                        );

                };


                // --------------------------------------------------
                // Material
                // --------------------------------------------------

                const createMaterial = () => {

                    if (settings.quads) {

                        return new MeshStandardMaterial({

                            color: "white",

                            vertexColors: true,

                            side: DoubleSide,

                            depthTest: true,

                            depthWrite: hasProjection ? false : true,

                            polygonOffset: hasProjection,

                            polygonOffsetFactor: hasProjection ? -1 : 0,

                            polygonOffsetUnits: hasProjection ? -1 : 0,

                            metalness: 0,

                            roughness: 0.9,

                            normalScale: new Vector2(0.8, 0.8)

                        });

                    }

                    return new LineBasicMaterial({

                        color: "white",

                        vertexColors: true

                    });

                };

                let material = createMaterial();

                let mesh = settings.quads

                    ? new Mesh(generate(), material)

                    : new Line(generate(), material);

                mesh.name = "DSTEmbroidery";
                mesh.frustumCulled = true;

                if (hasProjection) {
                    mesh.renderOrder = 1;
                }


                // --------------------------------------------------
                // Draw range
                // --------------------------------------------------

                const applyDrawRange = () => {

                    const geometry = mesh.geometry;

                    const range = MathUtils.clamp(
                        settings.drawRange ?? 1,
                        0,
                        1
                    );

                    const ends = geometry.userData.stitchIndexEnds;

                    if (ends) {

                        const count = Math.floor(
                            range * ends.length
                        );

                        geometry.setDrawRange(
                            0,
                            count > 0 ? ends[count - 1] : 0
                        );

                    } else {

                        const position = geometry.getAttribute("position");

                        geometry.setDrawRange(
                            0,
                            Math.floor(range * position.count)
                        );

                    }

                };


                // --------------------------------------------------
                // Design API
                // --------------------------------------------------

                const thisLoader = this;

                const design = {

                    mesh,

                    stitches: parsed.stitches,

                    header: parsed.header,

                    projection: settings.projection || null,

                    get quads() {
                        return settings.quads;
                    },

                    set quads(value) {

                        if (hasProjection && !value) {

                            console.warn(
                                "DSTLoader: projection requires quads."
                            );

                            return;

                        }

                        settings.quads = !!value;

                        rebuildMesh();

                    },

                    get threadThickness() {
                        return settings.threadThickness;
                    },

                    set threadThickness(value) {

                        settings.threadThickness = Number(value);

                        design.rebuild();

                    },

                    get jumpThreadThickness() {
                        return settings.jumpThreadThickness;
                    },

                    set jumpThreadThickness(value) {

                        settings.jumpThreadThickness = Number(value);

                        design.rebuild();

                    },

                    get palette() {
                        return settings.palette;
                    },

                    set palette(value) {
                        design.updatePalette(value);
                    },

                    // --------------------------------------------------
                    // Update palette
                    // --------------------------------------------------

                    updatePalette(value) {

                        if (!Array.isArray(value) || !value.length) {

                            throw new TypeError(
                                "DSTLoader: palette must be a non-empty array."
                            );

                        }

                        // Normalise the palette without reparsing the DST file.
                        const nextPalette = thisLoader.createPalette(
                            value,
                            parsed.colorCount
                        );

                        // Convert palette entries into THREE.Color only once.
                        const paletteColors = thisLoader.createPaletteColors(
                            nextPalette
                        );

                        // Update each stitch's existing colour object.
                        thisLoader.applyPaletteToStitches(
                            parsed.stitches,
                            paletteColors
                        );

                        // Keep the settings and parsed data synchronised.
                        settings.palette = nextPalette;
                        parsed.palette = nextPalette;

                        // Update the existing GPU colour buffer directly.
                        // No raycasting, geometry generation or mesh replacement.
                        thisLoader.updateGeometryColors(
                            mesh.geometry,
                            parsed.stitches
                        );

                        return design;

                    },

                    // Backwards-compatible spelling.
                    updatePallete(value) {
                        return design.updatePalette(value);
                    },

                    get drawRange() {
                        return settings.drawRange ?? 1;
                    },

                    set drawRange(value) {

                        settings.drawRange = MathUtils.clamp(
                            Number(value),
                            0,
                            1
                        );

                        applyDrawRange();

                    },

                    rebuild() {

                        const next = generate();

                        const old = mesh.geometry;

                        mesh.geometry = next;

                        old.dispose();

                        applyDrawRange();

                        return mesh;

                    },

                    updateProjection() {

                        if (!hasProjection) return mesh;

                        updateTargets();

                        return design.rebuild();

                    },

                    dispose() {

                        mesh.geometry.dispose();
                        material.dispose();

                    },

                    // --------------------------------------------------
                    // Texture rendering
                    // --------------------------------------------------

                    toTexture(renderer, scene, maxDim = 1024, padding = 10) {

                        const bounds = new Box3().setFromObject(mesh);

                        const size = bounds.getSize(new Vector3());

                        const center = bounds.getCenter(new Vector3());

                        const aspect = size.x / Math.max(size.y, 1e-6);

                        const width = Math.max(
                            1,
                            Math.floor(maxDim * Math.max(1, aspect))
                        );

                        const height = Math.max(
                            1,
                            Math.floor(maxDim * Math.max(1, 1 / aspect))
                        );

                        const target = new WebGLRenderTarget(
                            width,
                            height,
                            {

                                generateMipmaps: true,

                                minFilter: LinearMipmapLinearFilter,

                                magFilter: LinearFilter,

                                format: RGBAFormat

                            }
                        );

                        const pad = padding * 0.001;

                        let camera;

                        if (hasProjection) {

                            const halfX = projector.size.x * 0.5 + pad;
                            const halfY = projector.size.y * 0.5 + pad;

                            camera = new OrthographicCamera(

                                -halfX,
                                halfX,

                                halfY,
                                -halfY,

                                0.01,
                                Math.max(projector.size.z + 100, 100)

                            );

                            camera.position.copy(
                                projector.object.localToWorld(
                                    new Vector3(
                                        0,
                                        0,
                                        projector.size.z * 0.5 + 0.01
                                    )
                                )
                            );

                            camera.quaternion.copy(
                                projector.object.quaternion
                            );

                            camera.up.set(0, 1, 0).applyQuaternion(
                                camera.quaternion
                            );

                        } else {

                            camera = new OrthographicCamera(

                                -size.x * 0.5 - pad,
                                size.x * 0.5 + pad,

                                size.y * 0.5 + pad,
                                -size.y * 0.5 - pad,

                                0.01,
                                Math.max(size.z + 100, 100)

                            );

                            camera.position.set(
                                center.x,
                                center.y,
                                bounds.max.z + 10
                            );

                            camera.lookAt(center);

                        }

                        camera.updateMatrixWorld(true);

                        const oldTarget = renderer.getRenderTarget();

                        const oldColor = renderer.getClearColor(
                            new Color()
                        );

                        const oldAlpha = renderer.getClearAlpha();

                        const oldBackground = scene.background;

                        const oldAutoClear = renderer.autoClear;

                        try {

                            scene.background = null;

                            renderer.autoClear = true;

                            renderer.setClearColor(0x000000, 0);

                            renderer.setRenderTarget(target);

                            renderer.clear(true, true, true);

                            renderer.render(scene, camera);

                            const pixels = new Uint8Array(
                                width * height * 4
                            );

                            renderer.readRenderTargetPixels(
                                target,
                                0,
                                0,
                                width,
                                height,
                                pixels
                            );

                            const canvas = document.createElement("canvas");

                            canvas.width = width;
                            canvas.height = height;

                            const context = canvas.getContext("2d");

                            const imageData = new ImageData(
                                new Uint8ClampedArray(pixels),
                                width,
                                height
                            );

                            context.putImageData(imageData, 0, 0);

                            design.canvas = canvas;

                            return target.texture;

                        } finally {

                            renderer.setRenderTarget(oldTarget);

                            renderer.setClearColor(
                                oldColor,
                                oldAlpha
                            );

                            renderer.autoClear = oldAutoClear;

                            scene.background = oldBackground;

                        }

                    }

                };


                // --------------------------------------------------
                // Rebuild mesh
                // --------------------------------------------------

                function rebuildMesh() {

                    const next = generate();

                    const old = mesh;
                    const oldGeometry = old.geometry;

                    const typeChanged =
                        (settings.quads && !old.isMesh) ||
                        (!settings.quads && !old.isLine);

                    if (typeChanged) {

                        const oldMaterial = material;

                        material = createMaterial();

                        if (settings.quads) {

                            material.map = oldMaterial.map;
                            material.normalMap = oldMaterial.normalMap;
                            material.needsUpdate = true;

                        }

                        mesh = settings.quads

                            ? new Mesh(next, material)

                            : new Line(next, material);

                        mesh.position.copy(old.position);
                        mesh.quaternion.copy(old.quaternion);
                        mesh.scale.copy(old.scale);

                        mesh.renderOrder = old.renderOrder;
                        mesh.frustumCulled = old.frustumCulled;

                        if (old.parent) {

                            old.parent.add(mesh);
                            old.parent.remove(old);

                        }

                        oldMaterial.dispose();

                    } else {

                        mesh.geometry = next;

                    }

                    mesh.name = "DSTEmbroidery";

                    oldGeometry.dispose();

                    design.mesh = mesh;

                    applyDrawRange();

                    return mesh;

                }


                applyDrawRange();

                if (typeof onLoad === "function") {
                    onLoad(design);
                }

            })

            .catch(error => {

                if (typeof onError === "function") {
                    onError(error);
                } else {
                    console.error(error);
                }

            });

    }

}

export { DSTLoaderSurfaceProjection };